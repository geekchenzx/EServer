import { debugLog } from '@/main/utils/utils'
import ProcessExtend from '@/main/utils/ProcessExtend'
import ChildApp from '@/main/services/childApp/ChildApp'
import { parseTemplateStrings, sleep } from '@/shared/utils/utils'
import child_process from 'child_process'
import fsPromises from 'fs/promises'
import path from 'path'
import FileUtil from '@/main/utils/FileUtil'
import GetDataPath from '@/shared/helpers/GetDataPath'
import TcpProcess from '@/main/utils/TcpProcess'

export default class ServerControl {
    /**
     * ChildAppItem
     * @param item {ChildAppItem}
     * @returns {Promise<void>}
     */
    static async start(item) {
        const itemMap = ServerControl.parseServerFields(item)
        const ctrlProcessPath = ServerControl.getControlProcessPath(itemMap)
        const workDir = item.IsCustom ? path.dirname(ctrlProcessPath) : ChildApp.getDir(item)
        if (!(await FileUtil.Exists(ctrlProcessPath))) {
            throw new Error(`${ctrlProcessPath} 文件不存在！`)
        }
        //MySQL 8.0 在 Windows 下会由监控进程拉起真正的工作进程，只清理端口对应进程/工作进程不够：
        //残留的监控进程会重新拉起实例，导致重复启动时多个实例争抢数据目录而启动失败
        if (ServerControl.isMySQL(item)) {
            await ProcessExtend.killByPath(ctrlProcessPath)
        }
        item.isRunning = true
        item.errMsg = ''
        const command = `${ctrlProcessPath} ${itemMap.StartServerArgs}`
        const options = { cwd: workDir, shell: true } //使用shell，childProcess返回的pid是shell的pid
        const childProcess = child_process.spawn(command, [], options)

        //只处理当前这次启动对应的进程事件：killByPath 结束旧进程后，旧进程的 close/stderr 事件可能延迟到达，
        //若不加判断会把刚启动的新进程误标记为已停止
        const isCurrentProcess = () => item.pid === childProcess.pid

        childProcess.stderr.on('data', (data) => {
            if (!isCurrentProcess()) return
            debugLog('stderr data', data?.toString())
            item.errMsg = data?.toString()
        })

        childProcess.on('error', (err) => {
            if (!isCurrentProcess()) return
            debugLog('spawn error', err?.toString())
            item.isRunning = false
            item.pid = undefined
            item.errMsg = err?.toString()
        })

        childProcess.on('close', (code) => {
            if (!isCurrentProcess()) return
            debugLog(`${path.basename(ctrlProcessPath)},exit code ${code}`)
            item.isRunning = false
        })

        debugLog('ServerControl start command:', command)
        debugLog(`${path.basename(ctrlProcessPath)},pid ${childProcess.pid}`)

        item.pid = childProcess.pid
        await ServerControl.waitForStart(item)
    }

    /**
     * 等待服务端口监听，确保服务真正启动完成后才返回
     * @param item {ChildAppItem}
     * @returns {Promise<void>}
     */
    static async waitForStart(item) {
        if (!item.ServerPort) {
            return
        }
        const timeoutSeconds = item.StartTimeoutSeconds ?? 60
        const deadline = Date.now() + timeoutSeconds * 1000
        let exitedEarly = false
        while (Date.now() < deadline) {
            const pid = await TcpProcess.getPidByPort(item.ServerPort)
            if (pid) {
                return
            }
            if (!item.isRunning) {
                exitedEarly = true
                break
            }
            await sleep(500)
        }
        if (!exitedEarly && item.KillOnStartTimeout === false) {
            //进程仍在运行，只是初始化较慢（例如数据量很大的 MySQL）。
            //不再当作失败弹错，也不杀进程，交给后台继续初始化，避免用户重试导致反复重启。
            debugLog(`${item.Name} 在 ${timeoutSeconds}s 内端口 ${item.ServerPort} 尚未就绪，继续在后台初始化`)
            return
        }
        if (!exitedEarly) {
            await ProcessExtend.kill(item.pid, true)
            item.isRunning = false
        }
        const errDetail = await ServerControl.getStartErrorDetail(item)
        const reason = exitedEarly ? '启动失败，进程已退出' : `启动超时，端口 ${item.ServerPort} 未打开`
        throw new Error(`${item.Name} ${reason}！${errDetail}`)
    }

    static async getStartErrorDetail(item) {
        const stderrMsg = item.errMsg ? String(item.errMsg).trim() : ''
        if (stderrMsg) {
            return `，${stderrMsg}`
        }
        const extraFiles = Array.isArray(item.ExtraFiles) ? item.ExtraFiles : []
        for (const extra of extraFiles) {
            if (!extra?.Path || !extra.Path.endsWith('.log')) continue
            const logPath = item.IsCustom ? extra.Path : ChildApp.getCommonPath(item, extra.Path)
            const tailErr = await ServerControl.readRecentLogErrors(logPath)
            if (tailErr) {
                return `，${tailErr}`
            }
        }
        return ''
    }

    static async readRecentLogErrors(logPath) {
        let fh
        try {
            const stat = await fsPromises.stat(logPath)
            if (!stat.size) return ''
            const readSize = Math.min(stat.size, 32 * 1024)
            const buffer = Buffer.alloc(readSize)
            fh = await fsPromises.open(logPath, 'r')
            await fh.read(buffer, 0, readSize, stat.size - readSize)
            const lines = buffer
                .toString('utf8')
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .slice(-20)
            const errorLines = lines.filter((line) => /\[ERROR]|fatal|error/i.test(line))
            const picked = (errorLines.length ? errorLines : lines).slice(-3)
            return picked.join('\n')
        } catch {
            return ''
        } finally {
            await fh?.close()
        }
    }

    /**
     *
     * @param item{ChildAppItem}
     * @returns {Promise<void>}
     */
    static async stop(item) {
        const itemMap = ServerControl.parseServerFields(item)
        if (item.StopServerArgs) {
            const ctrlProcessPath = ServerControl.getControlProcessPath(itemMap)
            const command = `${ctrlProcessPath} ${itemMap.StopServerArgs}`
            const workDir = item.IsCustom ? path.dirname(ctrlProcessPath) : ChildApp.getDir(item)
            const options = { cwd: workDir, shell: true }
            child_process.spawn(command, [], options)
        } else {
            await ProcessExtend.kill(item.pid, true)
        }
        if (ServerControl.isMySQL(item)) {
            await ProcessExtend.killByPath(itemMap.ServerProcessPath)
        }
    }

    static isMySQL(item) {
        return !item.IsCustom && /^mysql-/i.test(item.DirName ?? '')
    }

    static getControlProcessPath(itemMap) {
        return itemMap.ControlProcessPath ? itemMap.ControlProcessPath : itemMap.ServerProcessPath
    }

    /**
     * 解析字段里的变量字符串
     * @param item{ChildAppItem}
     */
    static parseServerFields(item) {
        const workDir = item.IsCustom ? '' : ChildApp.getDir(item)
        const etcDir = GetDataPath.getEtcDir()
        const fields = ['ConfPath', 'ServerConfPath', 'ServerProcessPath', 'ControlProcessPath', 'StartServerArgs', 'StopServerArgs']
        const varMap = {
            WorkDir: workDir.replaceSlash(),
            EtcDir: path.join(etcDir, item.DirName ?? '').replaceSlash(),
            ServerPort: item.ServerPort
        }
        const itemMap = {}
        for (const field of fields) {
            if (Object.hasOwn(item, field)) itemMap[field] = item[field]
        }

        for (let i = 0; i < 3; i++) {
            //最多解析嵌套的层数为3层
            for (const field in itemMap) {
                itemMap[field] = parseTemplateStrings(itemMap[field], { ...itemMap, ...varMap })
            }
        }

        return itemMap
    }
}
