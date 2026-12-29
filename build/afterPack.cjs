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

    // 复制出来的 exe 此时还没有 EServer 的版本信息/图标（那是 rcedit 在打包末尾才写入的），
    // 这里先按 electron-builder 的规则补齐，保证文件属性显示为 EServer 而不是 Electron。
    const appInfo = context.packager.appInfo
    const rceditArgs = [
        targetPath,
        '--set-version-string', 'FileDescription', appInfo.productName,
        '--set-version-string', 'ProductName', appInfo.productName,
        '--set-version-string', 'LegalCopyright', appInfo.copyright,
        '--set-file-version', appInfo.shortVersion || appInfo.buildVersion,
        '--set-product-version', appInfo.shortVersionWindows || appInfo.getVersionInWeirdWindowsForm(),
        '--set-version-string', 'InternalName', path.basename(targetPath, '.exe'),
        '--set-version-string', 'OriginalFilename', '',
    ]
    if (appInfo.companyName) {
        rceditArgs.push('--set-version-string', 'CompanyName', appInfo.companyName)
    }
    const iconPath = await context.packager.getIconPath()
    if (iconPath) {
        rceditArgs.push('--set-icon', iconPath)
    }
    rceditArgs.push('--set-requested-execution-level', 'asInvoker')

    // 借助 electron-builder 自带的 rcedit 写入版本信息并修改清单执行级别
    const { executeAppBuilder } = require('builder-util')
    await executeAppBuilder(['rcedit', '--args', JSON.stringify(rceditArgs)], undefined, {}, 3)

    // 校验：确认清单里已没有 requireAdministrator
    const data = fs.readFileSync(targetPath)
    if (data.includes(Buffer.from('requireAdministrator'))) {
        throw new Error(`[after-pack] ${TARGET_EXE} 的清单仍为 requireAdministrator`)
    }
    console.log(`[after-pack] 已生成 ${TARGET_EXE}（asInvoker）`)
}
