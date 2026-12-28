import { app } from 'electron'
import path from 'path'
import Settings from '@/main/Settings'
import ChildApp from '@/main/services/childApp/ChildApp'
import CustomChildApp from '@/main/services/childApp/CustomChildApp'
import ServerControl from '@/main/services/ServerControl'
import Website from '@/main/services/website/Website'
import McpService from '@/main/services/Mcp/McpService'
import McpClient from '@/main/services/Mcp/McpClient'
import ProcessLibrary from '@/main/helpers/ProcessLibrary'
import GetDataPath from '@/shared/helpers/GetDataPath'
import OneClick from '@/shared/helpers/OneClick'
import TcpProcess from '@/main/utils/TcpProcess'
import ProcessExtend from '@/main/utils/ProcessExtend'
import Hosts from '@/main/utils/Hosts'
import { filterServerList } from '@/shared/helpers/childApp'
import { getProcessList, initServerListStatus } from '@/shared/helpers/process'
import { sleep } from '@/shared/utils/utils'

const SERVER_FIELDS = ['Name', 'ServerName', 'Type', 'DirName', 'ServerPort', 'IsCustom', 'isRunning', 'pid']

function pickServer(item) {
    const result = {}
    for (const field of SERVER_FIELDS) {
        if (item[field] !== undefined) result[field] = item[field]
    }
    return result
}

async function getServerList() {
    const builtIn = await ChildApp.getList()
    const installed = []
    for (const item of builtIn) {
        if (await ChildApp.IsInstalled(item)) {
            installed.push({ ...item })
        }
    }
    const custom = (await CustomChildApp.getList()).map((item) => ({ ...item, IsCustom: true }))
    const servers = filterServerList([...installed, ...custom])
    const processList = await getProcessList(async (options) => await ProcessLibrary.getList(options))
    await initServerListStatus(servers, processList, false)
    return servers
}

async function findServer(name) {
    const servers = await getServerList()
    const item = servers.find((s) => s.Name === name || s.ServerName === name)
    if (!item) {
        throw new Error(`服务不存在或未安装: ${name}`)
    }
    return item
}

async function waitForStopped(item) {
    for (let i = 0; i < 10; i++) {
        if (!item.pid || !ProcessExtend.pidIsRunning(item.pid)) {
            item.isRunning = false
            return
        }
        await sleep(500)
    }
    item.isRunning = false
}

function validateMcpConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new Error('MCP 服务配置必须是对象')
    }
    if (config.command) {
        if (typeof config.command !== 'string') throw new Error('command 必须是字符串')
    } else if (config.url) {
        if (!['sse', 'http'].includes(config.type)) throw new Error('远程 MCP 服务 type 必须是 sse 或 http')
    } else {
        throw new Error('配置必须包含 command（stdio）或 url（sse/http）')
    }
}

export const TOOLS = [
    {
        name: 'eserver_get_info',
        description: '获取 EServer 版本、运行平台、数据目录与配置目录',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_list_servers',
        description: '列出所有已安装的服务（Nginx、PHP、MySQL、Redis 等）及其运行状态和 PID',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_start_server',
        description: '按名称启动指定服务，等待端口就绪后返回',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string', description: '服务名称，如 Nginx、MySQL-5.7、PHP-8.2' } },
            required: ['name']
        }
    },
    {
        name: 'eserver_stop_server',
        description: '按名称停止指定服务',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string', description: '服务名称' } },
            required: ['name']
        }
    },
    {
        name: 'eserver_restart_server',
        description: '按名称重启指定服务',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string', description: '服务名称' } },
            required: ['name']
        }
    },
    {
        name: 'eserver_one_click_start',
        description: '按设置中的一键启动列表和依赖顺序启动所有服务',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_one_click_stop',
        description: '按反向依赖顺序停止所有一键启动列表中的服务',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_list_child_apps',
        description: '列出应用商店中的子应用及其安装状态',
        inputSchema: {
            type: 'object',
            properties: { installedOnly: { type: 'boolean', description: '仅返回已安装的子应用' } }
        }
    },
    {
        name: 'eserver_list_websites',
        description: '列出 Nginx 站点配置（域名、端口、根目录等）',
        inputSchema: {
            type: 'object',
            properties: { search: { type: 'string', description: '按域名关键字过滤' } }
        }
    },
    {
        name: 'eserver_get_website_info',
        description: '获取指定站点的基本配置',
        inputSchema: {
            type: 'object',
            properties: { confName: { type: 'string', description: '站点配置文件名，可通过 eserver_list_websites 获取' } },
            required: ['confName']
        }
    },
    {
        name: 'eserver_add_website',
        description: '新增一个 Nginx 站点，可选同步 hosts 文件',
        inputSchema: {
            type: 'object',
            properties: {
                serverName: { type: 'string', description: '域名，如 myapp.test' },
                port: { type: 'number', description: '监听端口，默认 80' },
                rootPath: { type: 'string', description: '站点根目录，默认在数据目录 www/域名 下' },
                phpVersion: { type: 'string', description: 'PHP 版本，如 8.2，留空表示纯静态站点' },
                syncHosts: { type: 'boolean', description: '是否同步写入 hosts 文件，默认 true' }
            },
            required: ['serverName']
        }
    },
    {
        name: 'eserver_delete_website',
        description: '删除指定 Nginx 站点配置',
        inputSchema: {
            type: 'object',
            properties: { confName: { type: 'string', description: '站点配置文件名' } },
            required: ['confName']
        }
    },
    {
        name: 'eserver_get_port_process',
        description: '查询本地 TCP 监听端口及占用进程；传 port 时只查该端口',
        inputSchema: {
            type: 'object',
            properties: { port: { type: 'number', description: '指定端口号' } }
        }
    },
    {
        name: 'eserver_get_settings',
        description: '获取 EServer 的全部设置项',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_set_setting',
        description: '修改指定设置项',
        inputSchema: {
            type: 'object',
            properties: {
                key: { type: 'string', description: '设置项名称' },
                value: { description: '设置项值' }
            },
            required: ['key']
        }
    },
    {
        name: 'eserver_list_mcp_servers',
        description: '列出 mcp.json 中配置的 MCP 服务及其连接状态',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_add_mcp_server',
        description: '新增一个 MCP 服务配置到 mcp.json',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'MCP 服务名称' },
                config: {
                    type: 'object',
                    description: '标准 mcp.json 服务配置：stdio 为 {command,args?,env?}，远程为 {type:"sse"|"http",url,headers?}'
                }
            },
            required: ['name', 'config']
        }
    },
    {
        name: 'eserver_update_mcp_server',
        description: '修改或重命名一个 MCP 服务配置',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: '原服务名称' },
                newName: { type: 'string', description: '新名称，可选' },
                config: { type: 'object', description: '新的服务配置' }
            },
            required: ['name', 'config']
        }
    },
    {
        name: 'eserver_delete_mcp_server',
        description: '从 mcp.json 删除一个 MCP 服务配置',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string', description: '服务名称' } },
            required: ['name']
        }
    },
    {
        name: 'eserver_get_mcp_client_status',
        description: '获取 EServer MCP 客户端总开关及各服务连接状态',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'eserver_set_mcp_client_enabled',
        description: '开启或关闭 EServer 对 mcp.json 中服务的连接',
        inputSchema: {
            type: 'object',
            properties: { enabled: { type: 'boolean', description: 'true 开启连接，false 断开全部连接' } },
            required: ['enabled']
        }
    }
]

async function callTool(name, args = {}) {
    const params = args && typeof args === 'object' ? args : {}
    switch (name) {
        case 'eserver_get_info':
            return {
                version: app?.getVersion?.() ?? '',
                platform: process.platform,
                arch: process.arch,
                dataDir: GetDataPath.getDir(),
                configDir: GetDataPath.getEtcDir(),
                mcpConfigPath: McpService.getConfigPath()
            }

        case 'eserver_list_servers':
            return (await getServerList()).map(pickServer)

        case 'eserver_start_server': {
            const item = await findServer(params.name)
            if (item.isRunning) return { ...pickServer(item), message: '服务已在运行' }
            await ServerControl.start(item)
            return { ...pickServer(item), isRunning: true, message: `服务 ${item.Name} 已启动` }
        }

        case 'eserver_stop_server': {
            const item = await findServer(params.name)
            if (!item.isRunning) return { ...pickServer(item), message: '服务未运行' }
            await ServerControl.stop(item)
            await waitForStopped(item)
            return { ...pickServer(item), isRunning: false, message: `服务 ${item.Name} 已停止` }
        }

        case 'eserver_restart_server': {
            const item = await findServer(params.name)
            if (item.isRunning) {
                await ServerControl.stop(item)
                await waitForStopped(item)
                if (item.isRunning) throw new Error(`服务 ${item.Name} 停止失败`)
            }
            await ServerControl.start(item)
            return { ...pickServer(item), isRunning: true, message: `服务 ${item.Name} 已重启` }
        }

        case 'eserver_one_click_start': {
            const servers = await getServerList()
            await OneClick.handle(async (item) => {
                const fresh = await findServer(item.Name)
                if (!fresh.isRunning) await ServerControl.start(fresh)
            }, servers)
            return { message: '一键启动完成', servers: (await getServerList()).map(pickServer) }
        }

        case 'eserver_one_click_stop': {
            const servers = await getServerList()
            await OneClick.handle(
                async (item) => {
                    const fresh = await findServer(item.Name)
                    if (fresh.isRunning) {
                        await ServerControl.stop(fresh)
                        await waitForStopped(fresh)
                    }
                },
                servers,
                true
            )
            return { message: '一键停止完成', servers: (await getServerList()).map(pickServer) }
        }

        case 'eserver_list_child_apps': {
            const list = await ChildApp.getList()
            const result = []
            for (const item of list) {
                const installed = await ChildApp.IsInstalled(item)
                if (params.installedOnly && !installed) continue
                result.push({ Name: item.Name, Type: item.Type, DirName: item.DirName, Installed: installed })
            }
            return result
        }

        case 'eserver_list_websites':
            return await Website.getList(params.search)

        case 'eserver_get_website_info':
            return await Website.getBasicInfo(params.confName)

        case 'eserver_add_website': {
            if (!params.serverName) throw new Error('serverName 不能为空')
            const rootPath = params.rootPath || path.join(Settings.get('WebsiteDir'), params.serverName).replaceSlash()
            const websiteInfo = {
                serverName: params.serverName,
                port: params.port ?? 80,
                rootPath,
                phpVersion: params.phpVersion || '',
                syncHosts: params.syncHosts !== false
            }
            await Website.add(websiteInfo)
            if (websiteInfo.syncHosts) {
                try {
                    await Hosts.add(websiteInfo.serverName)
                } catch (e) {
                    return { ...websiteInfo, confName: Website.getConfName(websiteInfo.serverName, websiteInfo.port), warning: `hosts 同步失败: ${e?.message ?? e}` }
                }
            }
            return { ...websiteInfo, confName: Website.getConfName(websiteInfo.serverName, websiteInfo.port), message: '站点已添加' }
        }

        case 'eserver_delete_website':
            await Website.delete(params.confName)
            return { message: `站点 ${params.confName} 已删除` }

        case 'eserver_get_port_process': {
            if (params.port !== undefined) {
                const pid = await TcpProcess.getPidByPort(params.port)
                const ipath = pid ? await TcpProcess.getPathByPort(params.port) : null
                return { port: params.port, pid, path: ipath }
            }
            const list = await TcpProcess.getList()
            return list.map(({ port, ip, pid, name, path: ipath }) => ({ port, ip, pid, name, path: ipath }))
        }

        case 'eserver_get_settings':
            return Settings.getAll()

        case 'eserver_set_setting': {
            if (!params.key) throw new Error('key 不能为空')
            Settings.set(params.key, params.value)
            return { key: params.key, value: Settings.get(params.key) }
        }

        case 'eserver_list_mcp_servers': {
            const servers = await McpService.getServers()
            const status = McpClient.getStatus()
            return Object.entries(servers).map(([Name, config]) => ({
                Name,
                ...config,
                status: status.servers[Name]?.status ?? 'disconnected',
                message: status.servers[Name]?.message ?? ''
            }))
        }

        case 'eserver_add_mcp_server':
            validateMcpConfig(params.config)
            await McpService.add(params.name, params.config)
            await McpClient.sync()
            return { message: `MCP 服务 ${params.name} 已添加` }

        case 'eserver_update_mcp_server':
            validateMcpConfig(params.config)
            await McpService.modify(params.name, params.newName || params.name, params.config)
            await McpClient.sync()
            return { message: `MCP 服务 ${params.newName || params.name} 已更新` }

        case 'eserver_delete_mcp_server':
            await McpService.del(params.name)
            await McpClient.sync()
            return { message: `MCP 服务 ${params.name} 已删除` }

        case 'eserver_get_mcp_client_status':
            return McpClient.getStatus()

        case 'eserver_set_mcp_client_enabled':
            return await McpClient.setEnabled(!!params.enabled)

        default:
            throw new Error(`未知工具: ${name}`)
    }
}

export default class McpTools {
    static getList() {
        return TOOLS
    }

    static async call(name, args) {
        return await callTool(name, args)
    }
}
