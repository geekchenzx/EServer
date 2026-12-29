// electron-builder afterPack 钩子（仅 Windows 生效）：
// EServer.exe 的清单是 requireAdministrator，无法被普通权限的 AI 客户端以子进程方式拉起 stdio 模式。
// 这里复制一份 EServer.exe 为 EServerMcp.exe，并把它清单里的执行级别改成 asInvoker，
// 专供 --mcp=stdio 使用；两者共用同一份资源目录与 app.asar，避免引入第二套代码。
const fs = require('fs')
const path = require('path')

const SOURCE_EXE = 'EServer.exe'
const TARGET_EXE = 'EServerMcp.exe'

exports.default = async function afterPack(context) {
    if (context.electronPlatformName !== 'win32') {
        return
    }
    const appOutDir = context.appOutDir
    const sourcePath = path.join(appOutDir, SOURCE_EXE)
    const targetPath = path.join(appOutDir, TARGET_EXE)
    if (!fs.existsSync(sourcePath)) {
        console.warn(`[after-pack] 未找到 ${sourcePath}，跳过生成 ${TARGET_EXE}`)
        return
    }
    fs.copyFileSync(sourcePath, targetPath)

    // 借助 electron-builder 自带的 rcedit 修改清单中的 requestedExecutionLevel
    const { executeAppBuilder } = require('builder-util')
    const args = [targetPath, '--set-requested-execution-level', 'asInvoker']
    await executeAppBuilder(['rcedit', '--args', JSON.stringify(args)], undefined, {}, 3)

    // 校验：确认清单里已没有 requireAdministrator
    const data = fs.readFileSync(targetPath)
    if (data.includes(Buffer.from('requireAdministrator'))) {
        throw new Error(`[after-pack] ${TARGET_EXE} 的清单仍为 requireAdministrator`)
    }
    console.log(`[after-pack] 已生成 ${TARGET_EXE}（asInvoker）`)
}
