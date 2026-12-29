import http from 'http'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { sleep } from '@/shared/utils/utils'
import Settings from '@/main/Settings'
import McpTools from '@/main/services/Mcp/McpTools'

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const DEFAULT_PROTOCOL_VERSION = '2025-03-26'
const MAX_BODY_SIZE = 1024 * 1024
const SERVER_NAME = 'eserver'
const PATH_NAME = '/mcp'
const DEFAULT_PORT = 38080

let httpServer = null
let httpHost = '127.0.0.1'
let httpPort = DEFAULT_PORT
const sessions = new Set()

let stdioActive = false
let stdioBuffer = ''
let stdioTimer = null
const originalConsole = {}

function serverInfo() {
    return { name: SERVER_NAME, version: app?.getVersion?.() ?? '' }
}

function rpcError(id, code, message) {
    return { jsonrpc: '2.0', id, error: { code, message } }
}

function rpcResult(id, result) {
    return { jsonrpc: '2.0', id, result }
}

function textResult(value) {
    return {
        content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
    }
}

/**
 * 处理单条 MCP JSON-RPC 消息，返回响应对象；通知类消息返回 null
 */
async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return rpcError(msg?.id ?? null, -32600, 'Invalid Request')
    }
    const { id, method, params } = msg
    const isNotification = id === undefined
    try {
        switch (method) {
            case 'initialize': {
                const requested = params?.protocolVersion
                const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION
                return rpcResult(id, {
                    protocolVersion,
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: serverInfo()
                })
            }
            case 'notifications/initialized':
            case 'notifications/cancelled':
            case '$/cancelRequest':
                return null
            case 'ping':
                return rpcResult(id, {})
            case 'tools/list':
                return rpcResult(id, { tools: McpTools.getList() })
            case 'tools/call': {
                if (!params || typeof params.name !== 'string') {
                    return rpcError(id, -32602, 'Invalid params: name is required')
                }
                return rpcResult(id, textResult(await McpTools.call(params.name, params.arguments || {})))
            }
            case 'resources/list':
                return rpcResult(id, { resources: [] })
            case 'resources/templates/list':
                return rpcResult(id, { resourceTemplates: [] })
            case 'prompts/list':
                return rpcResult(id, { prompts: [] })
            default:
                return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`)
        }
    } catch (e) {
        if (method === 'tools/call') {
            return rpcResult(id, { ...textResult(e?.message ?? String(e)), isError: true })
        }
        return isNotification ? null : rpcError(id, -32603, e?.message ?? 'Internal error')
    }
}

function isAllowedOrigin(origin) {
    if (!origin) return true
    try {
        const url = new URL(origin)
        return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    } catch {
        return false
    }
}

function corsHeaders(req) {
    const origin = req.headers.origin
    const headers = {
        'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Authorization',
        'Access-Control-Expose-Headers': 'Mcp-Session-Id'
    }
    if (origin) {
        headers['Access-Control-Allow-Origin'] = origin
        headers.Vary = 'Origin'
    }
    return headers
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
    const body = JSON.stringify(data)
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        ...extraHeaders
    })
    res.end(body)
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
            size += chunk.length
            if (size > MAX_BODY_SIZE) {
                reject(new Error('请求体过大'))
                req.destroy()
                return
            }
            chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', reject)
    })
}

async function handleHttpRequest(req, res) {
    const headers = corsHeaders(req)
    const url = new URL(req.url || '/', `http://${httpHost}`)
    if (url.pathname.replace(/\/$/, '') !== PATH_NAME) {
        sendJson(res, 404, { error: 'Not Found' }, headers)
        return
    }
    if (!isAllowedOrigin(req.headers.origin)) {
        sendJson(res, 403, { error: 'Forbidden origin' }, headers)
        return
    }
    if (req.method === 'OPTIONS') {
        res.writeHead(204, headers)
        res.end()
        return
    }
    if (req.method === 'GET') {
        sendJson(res, 405, { error: 'SSE streaming is not supported; use POST' }, { ...headers, Allow: 'POST, DELETE, OPTIONS' })
        return
    }
    if (req.method === 'DELETE') {
        const sessionId = req.headers['mcp-session-id']
        if (sessionId) sessions.delete(sessionId)
        res.writeHead(204, headers)
        res.end()
        return
    }
    if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' }, { ...headers, Allow: 'POST, DELETE, OPTIONS' })
        return
    }
    const accept = req.headers.accept || ''
    if (accept && !accept.includes('application/json') && !accept.includes('text/event-stream') && !accept.includes('*/*')) {
        sendJson(res, 406, { error: 'Accept must include application/json or text/event-stream' }, headers)
        return
    }

    readBody(req)
        .then(async (raw) => {
            if (!raw.trim()) {
                sendJson(res, 400, rpcError(null, -32700, 'Parse error'), headers)
                return
            }
            let payload
            try {
                payload = JSON.parse(raw)
            } catch {
                sendJson(res, 400, rpcError(null, -32700, 'Parse error'), headers)
                return
            }
            const batch = Array.isArray(payload) ? payload : [payload]
            const responses = (await Promise.all(batch.map(handleMessage))).filter(Boolean)
            if (!responses.length) {
                res.writeHead(202, headers)
                res.end()
                return
            }
            const extra = {}
            if (batch.some((msg) => msg?.method === 'initialize')) {
                const sessionId = crypto.randomUUID()
                sessions.add(sessionId)
                extra['Mcp-Session-Id'] = sessionId
            }
            sendJson(res, 200, Array.isArray(payload) ? responses : responses[0], { ...headers, ...extra })
        })
        .catch((e) => {
            if (!res.headersSent) {
                sendJson(res, 400, rpcError(null, -32700, e?.message ?? 'Bad Request'), headers)
            }
        })
}

export default class McpServer {
    static getHttpStatus() {
        return {
            enabled: !!httpServer,
            host: httpHost,
            port: httpPort,
            url: httpServer ? `http://${httpHost}:${httpPort}${PATH_NAME}` : null
        }
    }

    /**
     * 启动 HTTP 服务。端口固定使用，不自动顺延；
     * 只在应用重启导致旧实例尚未释放端口的场景下短暂重试。
     */
    static async startHttp({ port, host = '127.0.0.1' } = {}) {
        const requestPort = Number(port ?? Settings.get('McpServerPort') ?? DEFAULT_PORT) || DEFAULT_PORT
        if (httpServer && httpServer.listening && httpPort === requestPort && httpHost === host) {
            return McpServer.getHttpStatus()
        }
        if (httpServer) {
            await McpServer.stopHttp()
        }
        let lastError = null
        const retries = 5
        for (let attempt = 0; attempt < retries; attempt++) {
            const server = http.createServer(handleHttpRequest)
            try {
                await new Promise((resolve, reject) => {
                    server.once('error', reject)
                    server.listen(requestPort, host, () => {
                        server.off('error', reject)
                        resolve()
                    })
                })
                server.on('error', (e) => console.error('[McpServer] HTTP 服务异常:', e?.message ?? e))
                httpHost = host
                httpPort = requestPort
                httpServer = server
                return McpServer.getHttpStatus()
            } catch (e) {
                lastError = e
                server.close()
                if (e?.code !== 'EADDRINUSE') {
                    throw e
                }
                if (attempt < retries - 1) {
                    await sleep(300)
                }
            }
        }
        if (lastError?.code === 'EADDRINUSE') {
            throw new Error(`端口 ${requestPort} 已被占用，请更换端口或关闭占用进程后重试`)
        }
        throw lastError
    }

    static async stopHttp() {
        const server = httpServer
        httpServer = null
        sessions.clear()
        if (!server) return McpServer.getHttpStatus()
        await new Promise((resolve) => {
            server.close(() => resolve())
            server.closeAllConnections?.()
        })
        return McpServer.getHttpStatus()
    }

    static async setHttpEnabled(enabled, port) {
        if (enabled) {
            return await McpServer.startHttp({ port: port ?? Settings.get('McpServerPort') ?? DEFAULT_PORT })
        }
        return await McpServer.stopHttp()
    }

    /**
     * stdio 传输：按行读取 JSON-RPC，响应只写入 stdout，日志重定向到 stderr
     */
    static startStdio() {
        if (stdioActive) return
        stdioActive = true
        stdioBuffer = ''
        for (const key of ['log', 'info', 'debug']) {
            originalConsole[key] = console[key]
            console[key] = (...args) => console.error(...args)
        }
        // Windows 下 Electron GUI 进程的 process.stdin 会立即 EOF，这里直接轮询 fd 0。
        // 不能用 fstatSync(0).size 判断是否有数据：管道 EOF 后 size 仍为 0，
        // 会导致读取循环永远空转、客户端断开后进程残留。
        let queue = Promise.resolve()
        const timer = setInterval(() => {
            const buf = Buffer.alloc(64 * 1024)
            let n
            try {
                n = fs.readSync(0, buf, 0, buf.length)
            } catch (e) {
                if (e.code === 'EAGAIN') return
                // 管道写端关闭（客户端断开）时 Windows 下 readSync 抛出 EOF 错误
                if (e.code === 'EOF') {
                    exitStdio(0)
                    return
                }
                clearInterval(timer)
                console.error('[McpServer] stdio 读取失败:', e?.message ?? e)
                exitStdio(1)
                return
            }
            if (n === 0) {
                exitStdio(0)
                return
            }
            stdioBuffer += buf.slice(0, n).toString('utf8')
            queue = queue.then(async () => {
                let idx
                while ((idx = stdioBuffer.indexOf('\n')) >= 0) {
                    const line = stdioBuffer.slice(0, idx).trim()
                    stdioBuffer = stdioBuffer.slice(idx + 1)
                    if (!line) continue
                    let response
                    try {
                        response = await handleMessage(JSON.parse(line))
                    } catch {
                        response = rpcError(null, -32700, 'Parse error')
                    }
                    if (response) {
                        process.stdout.write(JSON.stringify(response) + '\n')
                    }
                }
            })
        }, 10)
        stdioTimer = timer

        // 退出前等待已入队的消息处理并写完响应，避免丢掉最后一条回复
        let exiting = false
        function exitStdio(code) {
            if (exiting) return
            exiting = true
            if (stdioTimer) clearInterval(stdioTimer)
            stdioTimer = null
            queue.finally(() => {
                McpServer.stopStdio()
                process.exit(code)
            })
        }
    }

    static stopStdio() {
        if (!stdioActive) return
        stdioActive = false
        if (stdioTimer) clearInterval(stdioTimer)
        stdioTimer = null
        for (const key of Object.keys(originalConsole)) {
            console[key] = originalConsole[key]
        }
    }

    /**
     * 生成可直接粘贴到 AI 客户端 mcp.json 的 EServer 自身接入配置
     */
    static getClientConfig() {
        const port = httpServer ? httpPort : Settings.get('McpServerPort') || DEFAULT_PORT
        const http = {
            mcpServers: {
                eserver: { type: 'http', url: `http://${httpHost}:${port}${PATH_NAME}` }
            }
        }
        const stdioArgs = app?.isPackaged ? ['--mcp=stdio'] : [app?.getAppPath?.() || '', '--mcp=stdio']
        // Windows 打包版主程序 EServer.exe 清单要求管理员权限，普通权限客户端无法以子进程方式拉起；
        // 打包钩子 build/afterPack.cjs 会额外生成 asInvoker 的 EServerMcp.exe 专供 stdio 使用
        let stdioCommand = process.execPath
        if (process.platform === 'win32' && app?.isPackaged) {
            const mcpCommand = path.join(path.dirname(process.execPath), 'EServerMcp.exe')
            if (fs.existsSync(mcpCommand)) {
                stdioCommand = mcpCommand
            }
        }
        const stdio = {
            mcpServers: {
                eserver: { command: stdioCommand, args: stdioArgs }
            }
        }
        return {
            http: JSON.stringify(http, null, 4),
            stdio: JSON.stringify(stdio, null, 4)
        }
    }

    /** 供测试或内部调用 */
    static handleMessage(msg) {
        return handleMessage(msg)
    }
}
