<template>
  <a-card size="small" :title="t('MCPService')" class="settings-card">
    <div class="mcp-server-row">
      <span>{{ t('McpServerEnable') }}</span>
      <a-switch :checked="serverEnabled" :loading="serverSwitching" @change="toggleServerEnabled" />
      <a-tag :color="serverEnabled ? 'green' : 'default'">
        {{ serverEnabled ? t('McpConnected') : t('McpDisconnected') }}
      </a-tag>
      <span v-if="serverEnabled" class="mcp-server-url">{{ serverUrl }}</span>
    </div>
    <div class="mcp-server-row">
      <span>{{ t('McpServerPort') }}</span>
      <a-input-number v-model:value="serverPort" :min="1" :max="65535" size="small" style="width: 110px" />
      <a-button size="small" style="margin-left: 8px" @click="applyServerPort">{{ t('Submit') }}</a-button>
      <span class="mcp-server-hint">{{ t('McpServerStdioHint') }}</span>
    </div>
    <div class="mcp-server-row">
      <span>{{ t('McpServerClientConfig') }}</span>
      <a-button size="small" @click="showClientConfig('http')">Streamable HTTP</a-button>
      <a-button size="small" style="margin-left: 8px" @click="showClientConfig('stdio')">stdio</a-button>
    </div>
  </a-card>

  <a-modal v-model:open="clientConfigVisible" width="600px" :title="t('McpServerClientConfig')" centered :mask-closable="false">
    <div class="mcp-server-hint" style="margin-bottom: 8px">{{ t('McpServerStdioHint') }}</div>
    <a-textarea :rows="10" :value="clientConfigJson" readonly />
    <template #footer>
      <a-button @click="clientConfigVisible = false">{{ t('Cancel') }}</a-button>
      <a-button type="primary" @click="copyClientConfig">{{ t('Copy') }}</a-button>
    </template>
  </a-modal>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { message } from 'ant-design-vue'
import { t } from '@/renderer/utils/i18n'
import { useMainStore } from '@/renderer/store'
import Ipc from '@/renderer/utils/Ipc'

const store = useMainStore()
const serverEnabled = ref(false)
const serverSwitching = ref(false)
const serverPort = ref(store.settings.McpServerPort || 38080)
const serverUrl = ref('')
const clientConfigVisible = ref(false)
const clientConfigJson = ref('{}')

const applyServerStatus = (status) => {
  serverEnabled.value = !!status.enabled
  serverUrl.value = status.url || ''
}

const loadServerStatus = async () => {
  try {
    applyServerStatus(await Ipc.call('mcpServerGetStatus'))
  } catch {
    /* ignore */
  }
}

const toggleServerEnabled = async (checked) => {
  serverSwitching.value = true
  try {
    applyServerStatus(await Ipc.call('mcpServerSetEnabled', checked, serverPort.value))
    store.settings.EnableMcpServer = checked
  } catch (e) {
    message.error(e?.message ?? e)
    await loadServerStatus()
  } finally {
    serverSwitching.value = false
  }
}

const applyServerPort = async () => {
  try {
    applyServerStatus(await Ipc.call('mcpServerSetEnabled', true, serverPort.value))
    store.settings.EnableMcpServer = true
    store.settings.McpServerPort = serverPort.value
    message.success(t('Submit'))
  } catch (e) {
    message.error(e?.message ?? e)
    await loadServerStatus()
  }
}

const showClientConfig = async (transport) => {
  try {
    const configs = await Ipc.call('mcpServerGetClientConfig')
    clientConfigJson.value = configs[transport] || '{}'
    clientConfigVisible.value = true
  } catch (e) {
    message.error(e?.message ?? e)
  }
}

const copyText = async (text) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = text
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

const copyClientConfig = async () => {
  await copyText(clientConfigJson.value)
}

onMounted(async () => {
  await loadServerStatus()
})
</script>

<style scoped lang="less">
.mcp-server-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.mcp-server-row:last-child {
  margin-bottom: 0;
}

.mcp-server-url {
  color: #999;
  font-family: monospace;
}

.mcp-server-hint {
  color: #999;
  font-size: 12px;
}
</style>
