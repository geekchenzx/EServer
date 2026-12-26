import { app, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import Store from 'electron-store'
import MainWindow from '@/main/MainWindow'
import '@/main/ipcListen'
import { extendPrototype, sleep } from '@/shared/utils/utils'
import { isWindows } from '@/main/utils/utils'
import I18n from '@/main/i18n/I18n'
import Service from '@/main/Service'
import Settings from '@/main/Settings'
import AppAutoLaunch from '@/main/utils/AutoLaunch'
import McpClient from '@/main/services/Mcp/McpClient'

let mainWindow
const serviceArg = process.argv.find((item) => ['--service=start', '--service=stop'].includes(item))
const gotTheLock = app.isPackaged ? app.requestSingleInstanceLock() : true //仅生产环境生效

if (!gotTheLock && !serviceArg) {
    app.quit()
} else {
    onReady()
    onRunning()
    onBeforeQuit()
}

async function createMainWindow() {
    // Create the browser window.
    mainWindow = new BrowserWindow({
        width: is.dev ? 1280 : 900,
        height: 650,
        minWidth: 900,
        minHeight: 650,
        resizable: true,
        titleBarStyle: 'hiddenInset',
        frame: !(process.platform === 'win32'),
        vibrancy: 'window',
        webPreferences: {
            preload: join(__dirname, '../preload/index.js'),
            sandbox: false,
            nodeIntegration: true,
            contextIsolation: false,
            webSecurity: false
        }
    })

    mainWindow.on('ready-to-show', () => {
        mainWindow.show()
    })

    mainWindow.on('page-title-updated', (e) => {
        e.preventDefault()
    })

    mainWindow.webContents.setWindowOpenHandler((details) => {
        shell.openExternal(details.url)
        return { action: 'deny' }
    })

    // HMR for renderer base on electron-vite cli.
    // Load the remote URL for development or the local html file for production.
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
        mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
        mainWindow.webContents.openDevTools()
    } else {
        mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
    }
    MainWindow.init(mainWindow)
}

function onReady() {
    app.on('ready', async () => {
        I18n.init()
        if (serviceArg) {
            const args = serviceArg.split('=')
            args[1] === 'start' ? await Service.start() : await Service.stop()
            await sleep(1000)
            app.exit()
        } else {
            await syncAutoLaunch()
            McpClient.autoStart()
            createMainWindow()
            Store.initRenderer()
        }
    })
}

async function syncAutoLaunch() {
    try {
        AppAutoLaunch.init(app)
        const settingVal = !!Settings.get('AutoLaunch')
        const systemVal = await AppAutoLaunch.isEnabled()
        if (settingVal === systemVal) {
            return
        }
        if (isWindows) {
            // Windows 上以设置项为准，把系统状态对齐到用户意图
            if (settingVal) {
                // 升级前只写了注册表 Run 项，没有计划任务，这里补建
                await AppAutoLaunch.enable()
            } else {
                await AppAutoLaunch.disable()
            }
        } else {
            Settings.set('AutoLaunch', systemVal)
        }
    } catch (e) {
        console.warn('[AutoLaunch] 启动同步失败:', e?.message ?? e)
    }
}

function onRunning() {
    app.on('second-instance', () => {
        // 当运行第二个实例时,将会聚焦到mainWindow这个窗口
        if (mainWindow && app.isPackaged) {
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.show()
        }
    })
    //activate only macos
    app.on('activate', () => {
        mainWindow.show()
    })
}

function onBeforeQuit() {
    app.on('before-quit', () => {
        MainWindow.forceQuit = true
        McpClient.stopAll()
        if (is.dev) mainWindow.webContents.closeDevTools()
    })
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

app.commandLine.appendSwitch('--no-sandbox')
extendPrototype()
