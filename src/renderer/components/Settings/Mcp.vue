<template>
  <a-card size="small" class="settings-card">
    <template #title>
      <div class="mcp-title">
        <span>{{ t('MCPService') }}</span>
        <a-switch :checked="enabled" :loading="switching" @change="toggleEnabled" />
      </div>
    </template>
    <div class="mcp-list">
      <div v-for="item in mcpList" :key="item.Name" class="mcp-row">
        <div class="mcp-info">
          <span class="mcp-name">{{ item.Name }}</span>
          <span class="mcp-transport">{{ item.type || 'stdio' }}</span>
          <span class="mcp-address">{{ item.command || item.url }}</span>
          <span class="mcp-status">
            <a-tooltip v-if="statusOf(item.Name).status === 'error'" :title="statusOf(item.Name).message">
              <a-tag color="red">{{ t('McpFailed') }}</a-tag>
            </a-tooltip>
            <a-tag v-else-if="statusOf(item.Name).status === 'connected'" color="green">{{ t('McpConnected') }}</a-tag>
            <a-tag v-else-if="statusOf(item.Name).status === 'connecting'" color="orange">{{ t('McpConnecting') }}</a-tag>
            <a-tag v-else color="default">{{ t('McpDisconnected') }}</a-tag>
          </span>
        </div>
        <div class="mcp-actions">
          <a-button size="small" type="primary" style="margin-right: 5px" @click="showAddDialog(item)">
            {{ t('Modify') }}
          </a-button>
          <a-button size="small" type="primary" danger @click="del(item.Name)">{{ t('Delete') }}</a-button>
        </div>
      </div>
    </div>

    <div class="mcp-footer">
      <a-button type="primary" :icon="h(AppstoreAddOutlined)" @click="showAddDialog">{{ t('Add') }}</a-button>
      <a-button @click="showExportDialog">{{ t('ExportMcpConfig') }}</a-button>
    </div>
  </a-card>

  <a-modal
    v-model:open="visible"
    width="600px"
    :title="primaryName ? t('Modify') : t('Add')"
    :ok-text="t('Submit')"
    :cancel-text="t('Cancel')"
    centered
    :mask-closable="false"
    @ok="save"
  >
    <div class="modal-content">
      <a-form ref="formRef" :model="formData" name="basic" autocomplete="off">
        <a-form-item label="Name" name="Name" :rules="[{ required: true, message: t('cannotBeEmpty') }]">
          <a-input v-model:value="formData.Name" spellcheck="false" />
        </a-form-item>

        <a-form-item label="Transport" name="McpTransport" :rules="[{ required: true }]">
          <a-select v-model:value="formData.McpTransport" style="width: 180px" :options="transportOptions" />
        </a-form-item>

        <a-form-item v-if="isMcpStdio" label="Command" name="McpCommand" :rules="[{ required: true, message: t('cannotBeEmpty') }]">
          <a-input v-model:value="formData.McpCommand" spellcheck="false" placeholder="npx" />
        </a-form-item>

        <a-form-item v-if="isMcpStdio" label="Args" name="McpArgs">
          <a-input v-model:value="formData.McpArgs" spellcheck="false" placeholder="-y @modelcontextprotocol/server-filesystem D:/workspace" />
        </a-form-item>

        <a-form-item v-if="isMcpStdio" label="Env" name="McpEnv">
          <a-textarea v-model:value="formData.McpEnv" :rows="3" spellcheck="false" placeholder="KEY=value" />
        </a-form-item>

        <a-form-item v-if="isMcpRemote" label="URL" name="McpUrl" :rules="[{ required: true, message: t('cannotBeEmpty') }]">
          <a-input v-model:value="formData.McpUrl" spellcheck="false" placeholder="http://127.0.0.1:3000/mcp" />
        </a-form-item>

        <a-form-item v-if="isMcpRemote" label="Headers" name="McpHeaders">
          <a-textarea v-model:value="formData.McpHeaders" :rows="3" spellcheck="false" placeholder="Authorization=Bearer xxx" />
        </a-form-item>
      </a-form>
    </div>
  </a-modal>

  <a-modal v-model:open="exportVisible" width="600px" :title="t('ExportMcpConfig')" centered :mask-closable="false">
    <a-textarea :rows="14" :value="configJson" readonly />
    <template #footer>
      <a-button @click="exportVisible = false">{{ t('Cancel') }}</a-button>
      <a-button style="margin-left: 8px" @click="copyMcpConfig">{{ t('Copy') }}</a-button>
      <a-button type="primary" style="margin-left: 8px" @click="downloadMcpConfig">{{ t('Download') }}</a-button>
    </template>
  </a-modal>
</template>

<script setup>
import { computed, h, onMounted, onUnmounted, reactive, ref } from 'vue'
import { message } from 'ant-design-vue'
import { AppstoreAddOutlined } from '@ant-design/icons-vue'
import { t } from '@/renderer/utils/i18n'
import { useMainStore } from '@/renderer/store'
import Ipc from '@/renderer/utils/Ipc'
import McpService from '@/main/services/Mcp/McpService'

const store = useMainStore()
const formRef = ref()
const visible = ref(false)
const exportVisible = ref(false)
const primaryName = ref('')
const configJson = ref('{}')
const mcpList = ref([])
const enabled = ref(false)
const switching = ref(false)
const serverStatus = ref({})
let statusTimer
const formData = reactive({
  Name: '',
  McpTransport: 'stdio',
  McpCommand: '',
  McpArgs: '',
  McpEnv: '',
  McpUrl: '',
  McpHeaders: ''
})

const transportOptions = [
  { value: 'stdio', label: 'stdio' },
  { value: 'sse', label: 'SSE' },
  { value: 'http', label: 'Streamable HTTP' }
]
const isMcpStdio = computed(() => formData.McpTransport === 'stdio')
const isMcpRemote = computed(() => formData.McpTransport !== 'stdio')

const refresh = async () => {
  mcpList.value = await McpService.getList()
}

const applyStatus = (status) => {
  enabled.value = !!status.enabled
  serverStatus.value = status.servers || {}
}

const statusOf = (name) => {
  if (!enabled.value) return { status: 'disabled', message: '' }
  return serverStatus.value[name] || { status: 'connecting', message: '' }
}

const loadStatus = async () => {
  try {
    applyStatus(await Ipc.call('mcpGetStatus'))
  } catch {
    /* ignore */
  }
}

const toggleEnabled = async (checked) => {
  switching.value = true
  try {
    applyStatus(await Ipc.call('mcpSetEnabled', checked))
    store.settings.EnableMcp = checked
  } catch (e) {
    message.error(e?.message ?? e)
    enabled.value = !checked
  } finally {
    switching.value = false
  }
}

const syncConnections = async () => {
  if (!enabled.value) return
  try {
    applyStatus(await Ipc.call('mcpSync'))
  } catch (e) {
    message.error(e?.message ?? e)
  }
}

onMounted(async () => {
  await Promise.all([refresh(), loadStatus()])
  statusTimer = setInterval(loadStatus, 3000)
})

onUnmounted(() => clearInterval(statusTimer))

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
  return Object.entries(obj || {})
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
}

const buildMcpConfig = (values) => {
  if (values.McpTransport === 'stdio') {
    const args = parseArgs(values.McpArgs)
    const env = parseKeyValueLines(values.McpEnv)
    return {
      command: values.McpCommand,
      ...(args.length ? { args } : {}),
      ...(env ? { env } : {})
    }
  }
  const headers = parseKeyValueLines(values.McpHeaders)
  return {
    type: values.McpTransport,
    url: values.McpUrl,
    ...(headers ? { headers } : {})
  }
}

const resetForm = () => {
  formData.Name = ''
  formData.McpTransport = 'stdio'
  formData.McpCommand = ''
  formData.McpArgs = ''
  formData.McpEnv = ''
  formData.McpUrl = ''
  formData.McpHeaders = ''
  primaryName.value = ''
}

const showAddDialog = (item = null) => {
  visible.value = true
  formRef?.value?.resetFields()
  resetForm()
  if (item) {
    formData.Name = item.Name
    formData.McpTransport = item.type || 'stdio'
    formData.McpCommand = item.command || ''
    formData.McpArgs = (item.args || []).map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ')
    formData.McpEnv = formatKeyValueLines(item.env)
    formData.McpUrl = item.url || ''
    formData.McpHeaders = formatKeyValueLines(item.headers)
    primaryName.value = item.Name
  }
}

const save = async () => {
  let values
  try {
    values = await formRef.value.validate()
  } catch (errorInfo) {
    console.log('Validate Failed:', errorInfo)
    return
  }
  if (values.Name !== primaryName.value && mcpList.value.some((item) => item.Name === values.Name)) {
    await message.error('Names cannot be repeated')
    return
  }
  const config = buildMcpConfig(values)
  try {
    if (primaryName.value) {
      await McpService.modify(primaryName.value, values.Name, config)
    } else {
      await McpService.add(values.Name, config)
    }
  } catch (error) {
    await message.error(error.message || error)
    return
  }
  await refresh()
  await syncConnections()
  visible.value = false
}

const del = async (Name) => {
  await McpService.del(Name)
  await refresh()
  await syncConnections()
}

const showExportDialog = async () => {
  configJson.value = await McpService.getConfigJson()
  exportVisible.value = true
}

const copyMcpConfig = async () => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(configJson.value)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = configJson.value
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
  const blob = new Blob([configJson.value], { type: 'application/json' })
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
</script>

<style scoped lang="less">
.mcp-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mcp-status {
  margin-left: 10px;
}

.mcp-list {
  max-height: 260px;
  overflow: auto;
}

.mcp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
}

.mcp-info {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}

.mcp-name {
  width: 150px;
}

.mcp-transport {
  width: 90px;
  color: #999;
}

.mcp-address {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #999;
}

.mcp-footer {
  display: flex;
  gap: 8px;
  margin-top: 15px;
}
</style>
