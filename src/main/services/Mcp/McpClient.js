import { spawn } from 'child_process'
import http from 'http'
import https from 'https'
import { app } from 'electron'
import Settings from '@/main/Settings'
import McpService from '@/main/services/Mcp/McpService'
import { isWindows } from '@/main/utils/utils'

const CONNECT_TIMEOUT = 8000
const clientInfo = () => ({ name: 'EServer', version: app?.getVersion?.() ?? '' })
const PROTOCOL_VERSION = '2024-11-05'
const connections = new Map()

/**
 * MCP 客户端连接管理：总开关开启时连接 mcp.json 中的服务，关闭时断开并结束子进程
 */
export default class McpClient {
    static getStatus() {
        const enabled = !!Settings.get('EnableMcp')
        const servers = {}
        for (const [name, conn] of connections) {
            servers[name] = { status: conn.status, message: conn.message || '' }
        }
        return { enabled, servers }
    }

    static async setEnabled(enabled) {
        Settings.set('EnableMcp', enabled)
        if (enabled) {
            await McpClient.startAll()
        } else {
            await McpClient.stopAll()
        }
        return McpClient.getStatus()
    }

    static async autoStart() {
        if (Settings.get('EnableMcp')) {
            try {
                await McpClient.startAll()
            } catch (e) {
                console.warn('[McpClient] 自动连接失败:', e?.message ?? e)
            }
        }
    }

    /** 配置变更后同步连接：停止不再存在的连接，连接新增/修改的服务 */
    static async sync() {
        if (!Settings.get('EnableMcp')) {
            return McpClient.getStatus()
        }
        const servers = await McpService.getServers()
        for (const name of [...connections.keys()]) {
            if (!servers[name]) {
                await McpClient._disconnect(name)
            }
        }
        await McpClient.startAll()
        return McpClient.getStatus()
    }

    static async startAll() {
        const servers = await McpService.getServers()
        await Promise.all(
            Object.entries(servers).map(async ([name, config]) => {
                await McpClient._disconnect(name)
                try {
                    const conn = config.command ? await McpClient._connectStdio(config) : await McpClient._connectRemote(config)
                    connections.set(name, { status: 'connected', ...conn })
                } catch (e) {
                    connections.set(name, { status: 'error', message: e?.message ?? String(e) })
                }
            })
        )
        return McpClient.getStatus()
    }

    static async stopAll() {
        for (const name of [...connections.keys()]) {
            await McpClient._disconnect(name)
        }
        return McpClient.getStatus()
    }

    static async _disconnect(name) {
        const conn = connections.get(name)
        if (!conn) return
        connections.delete(name)
        if (conn.child && !conn.child.killed) {
            McpClient._killProcess(conn.child)
        }
        if (conn.sessionId && conn.url) {
            await McpClient._closeRemoteSession(conn.url, conn.headers, conn.sessionId)
        }
    }

    static _initializeRequest(id = 1) {
        return {
            jsonrpc: '2.0',
            id,
            method: 'initialize',
            params: {
                protocolVersion: PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: clientInfo()
            }
        }
    }

    static _connectStdio(config) {
        return new Promise((resolve, reject) => {
            let child
            try {
                child = spawn(config.command, config.args || [], {
                    env: { ...process.env, ...(config.env || {}) },
                    stdio: ['pipe', 'pipe', 'pipe'],
                    windowsHide: true,
                    shell: isWindows
                })
            } catch (e) {
                reject(e)
                return
            }
            let buffer = ''
            let settled = false
            const finish = (err) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                child.stdout.off('data', onData)
                child.off('error', onError)
                child.off('exit', onExit)
                if (err) {
                    McpClient._killProcess(child)
                    reject(err)
                } else {
                    try {
                        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
                    } catch {
                        /* ignore */
                    }
                    resolve({ child })
                }
            }
            const onData = (chunk) => {
                buffer += chunk.toString()
                let idx
                while ((idx = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, idx).trim()
                    buffer = buffer.slice(idx + 1)
                    if (!line) continue
                    try {
                        const msg = JSON.parse(line)
                        if (msg.id === 1) {
                            if (msg.error) {
                                finish(new Error(msg.error.message || 'initialize 失败'))
                            } else if (msg.result) {
                                finish()
                            }
                        }
                    } catch {
                        /* 忽略非 JSON 输出 */
                    }
                }
            }
            const onError = (err) => finish(err)
            const onExit = (code) => finish(new Error(`进程退出 (${code})`))
            const timer = setTimeout(() => finish(new Error('连接超时')), CONNECT_TIMEOUT)

            child.stdout.on('data', onData)
            child.on('error', onError)
            child.on('exit', onExit)
            try {
                child.stdin.write(JSON.stringify(McpClient._initializeRequest()) + '\n')
            } catch (e) {
                finish(e)
            }
        })
    }

    static _connectRemote(config) {
        const body = JSON.stringify(McpClient._initializeRequest())
        return new Promise((resolve, reject) => {
            let url
            try {
                url = new URL(config.url)
            } catch {
                reject(new Error('URL 格式无效'))
                return
            }
            const lib = url.protocol === 'https:' ? https : http
            const headers = {
                ...(config.headers || {}),
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
                'Content-Length': Buffer.byteLength(body)
            }
            const req = lib.request(url, { method: 'POST', headers, timeout: CONNECT_TIMEOUT }, (res) => {
                let data = ''
                res.on('data', (chunk) => {
                    data += chunk
                })
                res.on('end', () => {
                    if (res.statusCode !== 200) {
                        reject(new Error(`HTTP ${res.statusCode}`))
                        return
                    }
                    const sseText = data
                        .split(/\r?\n/)
                        .filter((line) => line.startsWith('data:'))
                        .map((line) => line.slice(5).trim())
                        .join('\n')
                    try {
                        const msg = JSON.parse(sseText || data)
                        if (msg.error) {
                            reject(new Error(msg.error.message || 'initialize 失败'))
                        } else if (!msg.result) {
                            reject(new Error('initialize 无有效响应'))
                        } else {
                            resolve({
                                url: config.url,
                                headers: config.headers,
                                sessionId: res.headers['mcp-session-id']
                            })
                        }
                    } catch {
                        reject(new Error('响应格式无效'))
                    }
                })
            })
            req.on('timeout', () => req.destroy(new Error('连接超时')))
            req.on('error', reject)
            req.write(body)
            req.end()
        })
    }

    static _closeRemoteSession(url, headers = {}, sessionId) {
        return new Promise((resolve) => {
            try {
                const lib = url.startsWith('https:') ? https : http
                const req = lib.request(
                    url,
                    {
                        method: 'DELETE',
                        headers: { ...headers, 'Mcp-Session-Id': sessionId },
                        timeout: 2000
                    },
                    (res) => {
                        res.resume()
                        res.on('end', resolve)
                    }
                )
                req.on('error', resolve)
                req.on('timeout', () => {
                    req.destroy()
                    resolve()
                })
                req.end()
            } catch {
                resolve()
            }
        })
    }

    static _killProcess(child) {
        try {
            if (isWindows) {
                spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
            } else {
                child.kill('SIGTERM')
            }
        } catch {
            /* ignore */
        }
    }
}
