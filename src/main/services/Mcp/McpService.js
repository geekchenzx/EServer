import path from 'path'
import FileUtil from '@/main/utils/FileUtil'
import DirUtil from '@/main/utils/DirUtil'
import GetDataPath from '@/shared/helpers/GetDataPath'

/**
 * MCP 服务配置，独立于自定义应用，存放在 数据目录/custom/mcp/mcp.json
 * 文件格式与标准 mcp.json 一致：{ mcpServers: { name: {...} } }
 */
export default class McpService {
    static getConfigPath() {
        return path.join(GetDataPath.getDir(), 'custom', 'mcp', 'mcp.json')
    }

    static async getServers() {
        const configPath = McpService.getConfigPath()
        try {
            if (!(await FileUtil.Exists(configPath))) {
                return {}
            }
            const data = JSON.parse(await FileUtil.ReadAll(configPath))
            return data?.mcpServers || {}
        } catch {
            throw new Error(`${configPath} 配置文件错误！`)
        }
    }

    static async getList() {
        const servers = await McpService.getServers()
        return Object.entries(servers).map(([Name, config]) => ({ Name, ...config }))
    }

    static async getConfigJson() {
        return JSON.stringify({ mcpServers: await McpService.getServers() }, null, 4)
    }

    static async add(name, config) {
        const servers = await McpService.getServers()
        if (servers[name]) {
            throw new Error(`MCP service name already exists: ${name}`)
        }
        servers[name] = config
        await McpService.saveServers(servers)
    }

    static async modify(name, newName, config) {
        const servers = await McpService.getServers()
        if (!servers[name]) {
            throw new Error(`MCP service not found: ${name}`)
        }
        if (newName !== name && servers[newName]) {
            throw new Error(`MCP service name already exists: ${newName}`)
        }
        if (newName === name) {
            servers[name] = config
            await McpService.saveServers(servers)
            return
        }
        const updated = {}
        for (const [key, val] of Object.entries(servers)) {
            updated[key === name ? newName : key] = key === name ? config : val
        }
        await McpService.saveServers(updated)
    }

    static async del(name) {
        const servers = await McpService.getServers()
        if (!(name in servers)) {
            return
        }
        delete servers[name]
        await McpService.saveServers(servers)
    }

    static async saveServers(servers) {
        const configPath = McpService.getConfigPath()
        const dir = path.dirname(configPath)
        if (!(await DirUtil.Exists(dir))) {
            await DirUtil.Create(dir)
        }
        await FileUtil.WriteAll(configPath, JSON.stringify({ mcpServers: servers }, null, 4))
    }
}
