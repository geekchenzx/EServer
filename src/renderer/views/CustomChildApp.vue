<template>
  <div class="content-container">
    <div class="category">
      <a-radio-group v-model:value="typeSelected" button-style="solid" @change="radioGroupChange">
        <a-radio-button :value="AllType">{{ t('All') }}</a-radio-button>
        <a-radio-button :value="ChildAppTypes.Server">{{ t('Server') }}
        </a-radio-button>
        <a-radio-button :value="ChildAppTypes.PHP">PHP</a-radio-button>
        <a-radio-button :value="ChildAppTypes.Tool">{{ t('Tool') }}</a-radio-button>
        <a-radio-button :value="ChildAppTypes.MCP">{{ t('MCPService') }}</a-radio-button>
      </a-radio-group>
    </div>

    <div class="app-list piece">
      <div class="app-head">
        <div class="app-item">
          <div class="app-item-content">
            <div class="app-item-avatar"><span></span></div>
            <div class="app-item-title">{{ t('Name') }}</div>
            <div class="app-item-desc">{{ t('Desc') }}</div>
            <div class="app-item-operate">{{ t('Operation') }}</div>
          </div>
        </div>
      </div>

      <div class="app-body">
        <template v-for="item in customChildAppList" :key="item.Name">
          <div v-if="item.show" class="app-item">
            <div class="app-item-content">
              <div class="app-item-avatar"><span></span></div>
              <div class="app-item-title">{{ item.Name }}</div>
              <div class="app-item-desc">{{ t(item.Desc) }}</div>
              <div class="app-item-operate">
                <a-button type="primary" danger style="margin-right: 5px" @click="del(item.Name)">{{ t('Delete') }}
                </a-button>
                <a-button type="primary" style="margin-right: 5px" @click="showAddDialog(item)">{{ t('Modify') }}
                </a-button>
                <a-button v-if="item.CanOpen" @click="openApp(item)">{{ t('Open') }}</a-button>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>

    <a-card size="small">
      <div style="display: flex; justify-content: space-between">
        <a-button type="primary" :icon="h(AppstoreAddOutlined)" @click="showAddDialog">{{ t('Add') }}</a-button>
        <a-button @click="showExportDialog">{{ t('ExportMcpConfig') }}</a-button>
      </div>
    </a-card>
  </div>

  <a-modal width="600px" :title="mt('Add')" :ok-text="t('Submit')" :cancel-text="t('Cancel')" @ok="save"
           v-model:open="visible" centered :maskClosable="false">
    <div class="modal-content">
      <a-form ref="formRef" :model="formData" name="basic" autocomplete="off">
        <a-form-item label="Type" name="Type" :rules="[{ required: true}]">
          <a-select style="width: 120px;" v-model:value="formData.Type" :options="typeOptions" />
        </a-form-item>
        <a-form-item label="Control Process Mode" name="ctrlServerMode" :rules="[{ required: true}]"
                     v-if="formData.Type==ChildAppTypes.Server">
          <a-select style="width: 180px;" v-model:value="formData.ctrlServerMode" :options="ctrlServerModeOptions" />
        </a-form-item>

        <a-form-item label="Name" name="Name" :rules="[{ required:true, message: t('cannotBeEmpty')}]">
          <a-input v-model:value="formData.Name" spellcheck="false" :disabled="!!primaryName"
                   :placeholder="formData.Type==ChildAppTypes.PHP?'php-x.x.x':''"/>
        </a-form-item>

        <a-form-item label="Server Name" name="ServerName" v-if="isRealServer(formData.Type)">
          <a-tooltip
            :title="'In the Home page, instead of \'Name\' display.'+ ( primaryName?`Restart ${APP_NAME} to take effect`:'')">
            <a-input v-model:value="formData.ServerName" spellcheck="false" placeholder="" />
          </a-tooltip>
        </a-form-item>

        <a-form-item label="Control Process Path" name="ControlProcessPath"
                     v-if="formData.Type==ChildAppTypes.Server && formData.ctrlServerMode==1"
                     :rules="[{ required: true, message: t('cannotBeEmpty')}]">

          <InputOpenFileDialog v-model:value='formData.ControlProcessPath' :toForwardSlash='true'
                               :placeholder="isWindows?'bin/pg_ctl.exe':'bin/pg_ctl'" />
        </a-form-item>

        <a-form-item label="Server Process Path" name="ServerProcessPath" v-if="isRealServer(formData.Type)"
                     :rules="[{ required: true, message: t('cannotBeEmpty')}]">

          <InputOpenFileDialog v-model:value='formData.ServerProcessPath' :toForwardSlash='true'
                               :placeholder="getServerProcessPathPlaceholder()" />
        </a-form-item>

        <a-form-item label="Start Server Args" name="StartServerArgs" v-if="isRealServer(formData.Type)"
                     :rules="[{ required: formData.ctrlServerMode==1, message: t('cannotBeEmpty')}]">
          <a-input v-model:value="formData.StartServerArgs" spellcheck="false"
                   :placeholder="getStartServerArgsPlaceholder()" />
        </a-form-item>
        <a-form-item label="Stop Server Args" name="StopServerArgs"
                     v-if="formData.Type==ChildAppTypes.Server && formData.ctrlServerMode==1">
          <a-input v-model:value="formData.StopServerArgs" spellcheck="false" />
        </a-form-item>

        <a-form-item label="App Path" :name="isMacOS?'WorkDir':'ProcessPath'" v-if="formData.Type==ChildAppTypes.Tool"
                     :rules="[{ required: true, message: t('cannotBeEmpty')}]">
          <InputOpenFileDialog method="showOpenApp" v-model:value="formData.ProcessPath" :toForwardSlash="true"
                               v-if="isWindows" />
          <InputOpenFileDialog method="showOpenApp" v-model:value="formData.WorkDir" :toForwardSlash="true"
                               v-if="isMacOS" />
        </a-form-item>

        <a-form-item label="Transport" name="McpTransport" v-if="formData.Type==ChildAppTypes.MCP"
                     :rules="[{ required: true}]">
          <a-select style="width: 180px;" v-model:value="formData.McpTransport" :options="transportOptions" />
        </a-form-item>

        <a-form-item label="Command" name="McpCommand" v-if="isMcpStdio"
                     :rules="[{ required: true, message: t('cannotBeEmpty')}]">
          <a-input v-model:value="formData.McpCommand" spellcheck="false" placeholder="npx" />
        </a-form-item>

        <a-form-item label="Args" name="McpArgs" v-if="isMcpStdio">
          <a-input v-model:value="formData.McpArgs" spellcheck="false"
                   placeholder="-y @modelcontextprotocol/server-filesystem D:/workspace" />
        </a-form-item>

        <a-form-item label="Env" name="McpEnv" v-if="isMcpStdio">
          <a-textarea v-model:value="formData.McpEnv" :rows="3" spellcheck="false" placeholder="KEY=value" />
        </a-form-item>

        <a-form-item label="URL" name="McpUrl" v-if="isMcpRemote"
                     :rules="[{ required: true, message: t('cannotBeEmpty')}]">
          <a-input v-model:value="formData.McpUrl" spellcheck="false" placeholder="http://127.0.0.1:3000/mcp" />
        </a-form-item>

        <a-form-item label="Headers" name="McpHeaders" v-if="isMcpRemote">
          <a-textarea v-model:value="formData.McpHeaders" :rows="3" spellcheck="false"
                      placeholder="Authorization=Bearer xxx" />
        </a-form-item>

        <a-form-item :label="t('Desc')" name="Desc">
          <a-input v-model:value="formData.Desc" spellcheck="false" />
        </a-form-item>
      </a-form>
    </div>
  </a-modal>

  <a-modal width="600px" :title="t('ExportMcpConfig')" v-model:open="exportVisible" centered
           :maskClosable="false">
    <a-textarea :rows="14" :value="mcpConfigJson" readonly />
    <template #footer>
      <a-button @click="exportVisible = false">{{ t('Cancel') }}</a-button>
      <a-button style="margin-left: 8px" @click="copyMcpConfig">{{ t('Copy') }}</a-button>
      <a-button type="primary" style="margin-left: 8px" @click="downloadMcpConfig">{{ t('Download') }}
      </a-button>
    </template>
  </a-modal>
</template>
<script setup>
import { computed, h, reactive, ref } from 'vue'
import { mt, t } from '@/renderer/utils/i18n'
import { useMainStore } from '@/renderer/store'
import { storeToRefs } from 'pinia'
import { AppstoreAddOutlined,} from '@ant-design/icons-vue'
import { isRealServer } from '@/shared/helpers/childApp'
import { ChildAppTypes } from '@/main/helpers/constant'
import { isMacOS, isWindows } from '@/main/utils/utils'
import InputOpenFileDialog from '@/renderer/components/Input/InputOpenFileDialog.vue'
import Opener from '@/renderer/utils/Opener'
import CustomChildApp from '@/main/services/childApp/CustomChildApp'
import { message } from 'ant-design-vue'
import { APP_NAME } from '@/shared/helpers/constant'

const store = useMainStore()
const { customChildAppList } = storeToRefs(store)
const formRef = ref()
const AllType = 'AllType'
const typeSelected = ref(AllType)
const visible = ref(false)
const exportVisible = ref(false)
const primaryName = ref('')
const formData = reactive({
  Type: ChildAppTypes.Server,
  ctrlServerMode: 0,
  Name: '',
  WorkDir: '',
  ProcessPath: '',
  ServerName: '',
  ControlProcessPath: '',
  ServerConfPath: '',
  ServerProcessPath: '',
  StartServerArgs: '',
  StopServerArgs: '',
  McpTransport: 'stdio',
  McpCommand: '',
  McpArgs: '',
  McpEnv: '',
  McpUrl: '',
  McpHeaders: '',
  Desc: ''
})

const typeOptions = [
  { value: ChildAppTypes.Server, label: t('Server') },
  { value: ChildAppTypes.PHP, label: 'PHP' },
  { value: ChildAppTypes.Tool, label: t('Tool') },
  { value: ChildAppTypes.MCP, label: t('MCPService') }
]
const transportOptions = [
  { value: 'stdio', label: 'stdio' },
  { value: 'sse', label: 'SSE' },
  { value: 'http', label: 'Streamable HTTP' }
]
const isMcpStdio = computed(() => formData.Type === ChildAppTypes.MCP && formData.McpTransport === 'stdio')
const isMcpRemote = computed(() => formData.Type === ChildAppTypes.MCP && formData.McpTransport !== 'stdio')
const ctrlServerModeOptions = [
  { value: 0, label: 'Server Process' },
  { value: 1, label: 'Control Process' }
]

const parseArgs = (text) => {
  if (!text?.trim()) return []
  const args = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match
  while ((match = re.exec(text)) !== null) {
    args.push(match[1] ?? match[2] ?? match[3])
  }
  return args
}

const parseKeyValueLines = (text) => {
  const result = {}
  for (const line of (text || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx > 0) {
      result[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim()
    }
  }
  return Object.keys(result).length ? result : undefined
}

const formatKeyValueLines = (obj) => {
  return Object.entries(obj || {}).map(([key, value]) => `${key}=${value}`).join('\n')
}

const buildMcpConfig = (values) => {
  const transport = values.McpTransport || 'stdio'
  const mcp = { transport }
  if (transport === 'stdio') {
    mcp.command = values.McpCommand
    const args = parseArgs(values.McpArgs)
    if (args.length) mcp.args = args
    const env = parseKeyValueLines(values.McpEnv)
    if (env) mcp.env = env
  } else {
    mcp.url = values.McpUrl
    const headers = parseKeyValueLines(values.McpHeaders)
    if (headers) mcp.headers = headers
  }
  return mcp
}

const mcpConfigJson = computed(() => {
  const servers = {}
  for (const item of customChildAppList.value) {
    if (item.Type !== ChildAppTypes.MCP) continue
    const mcp = item.Mcp || {}
    if (mcp.transport === 'stdio') {
      servers[item.Name] = {
        command: mcp.command,
        ...(mcp.args ? { args: mcp.args } : {}),
        ...(mcp.env ? { env: mcp.env } : {})
      }
    } else {
      servers[item.Name] = {
        type: mcp.transport,
        url: mcp.url,
        ...(mcp.headers ? { headers: mcp.headers } : {})
      }
    }
  }
  return JSON.stringify({ mcpServers: servers }, null, 2)
})

const setShowList = (type) => {
  for (const item of customChildAppList.value) {
    if (type === AllType) {
      item.show = true
    } else {
      item.show = type === item.Type
    }
  }
}

setShowList(AllType)

const radioGroupChange = () => setShowList(typeSelected.value)

const showAddDialog = (item = null) => {
  visible.value = true
  formRef?.value?.resetFields()
  if (item) {
    Object.assign(formData, item)
    const mcp = item.Mcp || {}
    formData.McpTransport = mcp.transport || 'stdio'
    formData.McpCommand = mcp.command || ''
    formData.McpArgs = (mcp.args || []).map(arg => /\s/.test(arg) ? `"${arg}"` : arg).join(' ')
    formData.McpEnv = formatKeyValueLines(mcp.env)
    formData.McpUrl = mcp.url || ''
    formData.McpHeaders = formatKeyValueLines(mcp.headers)
    primaryName.value = item.Name
  } else {
    primaryName.value = ''
  }
}

const save = async () => {
  let values
  try {
    values = await formRef.value.validate()
    if (values.Type === ChildAppTypes.Tool) {
      values.CanOpen = true
    }
    if (values.Type === ChildAppTypes.MCP) {
      values.Mcp = buildMcpConfig(values)
    }
  } catch (errorInfo) {
    console.log('Validate Failed:', errorInfo)
    return
  }
  if (!primaryName.value && customChildAppList.value.find(item => item.Name === values.Name)) {
    await message.error('Names cannot be repeated')
    return
  }
  const item = { ...values }
  for (const key of ['show', 'IsCustom', 'McpTransport', 'McpCommand', 'McpArgs', 'McpEnv', 'McpUrl', 'McpHeaders']) {
    delete item[key]
  }
  if (values.Type !== ChildAppTypes.MCP) {
    delete item.Mcp
  }
  if (primaryName.value) {
    await CustomChildApp.modify(primaryName.value, item)
  } else {
    await CustomChildApp.add(item)
  }

  await store.refreshCustomChildAppList()
  typeSelected.value = AllType
  setShowList(AllType)
  visible.value = false
}

const showExportDialog = () => {
  exportVisible.value = true
}

const copyMcpConfig = async () => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(mcpConfigJson.value)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = mcpConfigJson.value
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }
    message.success(t('Copy'))
  } catch {
    message.error(t('Copy'))
  }
}

const downloadMcpConfig = () => {
  const blob = new Blob([mcpConfigJson.value], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'mcp.json'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  exportVisible.value = false
}

const del = async (Name) => {
  await CustomChildApp.del(Name)
  await store.refreshCustomChildAppList()
  setShowList(typeSelected.value)
}

const getServerProcessPathPlaceholder = () => {
  if (formData.Type === ChildAppTypes.PHP) {
    return isWindows ? 'php-cgi.exe' : 'sbin/php-fpm'
  }
  return ''
}
const getStartServerArgsPlaceholder = () => {
  if (formData.Type === ChildAppTypes.PHP) {
    return isWindows ? '-b 127.0.0.1:9200' : '-F'
  }
  return '-c xxx.conf'
}

const openApp = (item) => {
  let appPath
  if (isWindows) {
    appPath = item.ProcessPath
  } else if (isMacOS) {
    appPath = item.WorkDir
  }
  Opener.openApp(appPath)
}
</script>
<style scoped lang="less">
@import '@/renderer/assets/css/var';

.category {
  text-align: center;

  :deep(.ant-radio-button-wrapper) {
    width: 120px;
    text-align: center;
    height: 40px;
    line-height: 40px;
  }
}

.app-list {
  color: @colorText;
  display: flex;
  flex-direction: column;
  margin-top: 10px;
  margin-bottom: 10px;
  overflow: hidden;
  flex: 1;
}

.app-item {
  padding: 12px 0;
  border-bottom: 1px solid @colorBorderSecondary;

  .app-item-content {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
}

.app-body {
  flex: 1;
  overflow: auto;

  .app-item-content {
    height: calc(@controlHeight * 1px);
  }

  .app-item {
    &:hover {
      background: @colorBgTextHover;
    }
  }
}

.app-item-avatar {
  margin-left: 16px;
  margin-right: 16px;
  display: flex;

  > span {
    width: 25px;
  }

  > img {
    width: 25px;
    height: 25px;
  }
}

.app-item-title {
  width: 150px;
}

.app-item-desc {
  flex: 2;
}

.app-item-operate {
  flex: 1;
  justify-content: flex-start;
  display: flex;
  align-items: center;
  padding-right: 5px;
}
</style>
