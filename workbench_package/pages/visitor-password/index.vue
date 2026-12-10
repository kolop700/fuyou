<template>
  <view class="container" :style="{ background: theme.bgPrimary }">
    <!-- 环境光背景 -->
    <view class="ambient-bg"></view>

    <!-- 自定义导航栏 -->
    <custom-navbar title="住户密码" :showBack="true" />

    <scroll-view scroll-y class="scroll-content" :style="{ paddingTop: navbarHeight + 'px' }">
      <view class="page-content">
        <!-- 适用设备（住户密码绑定到所选门禁） -->
        <text class="section-title" :style="{ color: theme.textSecondary }">适用设备（可多选）</text>
        <view class="device-list">
          <view v-for="item in deviceList" :key="item.id" class="device-item">
            <button
              class="cu-btn device-btn"
              :style="item.selected
                ? { background: theme.colorAccent, color: '#fff' }
                : { background: theme.bgInput, color: theme.textSecondary, border: '1px solid ' + theme.borderColor }"
              @tap="toggleSelection(item.id)"
            >{{ item.name }}</button>
          </view>
        </view>
        <text v-if="!deviceList.length" class="device-empty" :style="{ color: theme.textTertiary }">暂无可用门禁设备</text>
        <text v-else-if="!hasSelection" class="device-tip" :style="{ color: theme.textTertiary }">请选择适用门禁，选择后密码自动生效</text>

        <!-- 住户密码 -->
        <view class="psw-card" :style="{ background: theme.bgCard, boxShadow: theme.shadowCard }">
          <text class="psw-label" :style="{ color: theme.textSecondary }">住户密码</text>
          <text class="psw-value" :style="{ color: theme.colorAccent }" @tap="copyPassword">{{ displayPassword }}</text>
          <text class="psw-hint" :style="{ color: theme.textTertiary }">{{ hasSelection && password ? '点击密码可复制' : '选择门禁后自动生成密码' }}</text>

          <view class="psw-divider" :style="{ background: theme.dividerColor }"></view>

          <view class="psw-row">
            <text class="psw-row-label" :style="{ color: theme.textSecondary }">有效期</text>
            <text class="psw-row-value" :style="{ color: theme.textPrimary }">{{ VALID_DAYS }} 天</text>
          </view>
          <view class="psw-row">
            <text class="psw-row-label" :style="{ color: theme.textSecondary }">到期日期</text>
            <text class="psw-row-value" :style="{ color: theme.textPrimary }">{{ expireDateText }}</text>
          </view>

          <!-- 同步状态：同步中 / 失败点击重试 -->
          <view class="sync-status" v-if="syncing || syncError" @tap="retrySync">
            <text class="sync-text">{{ syncing ? '正在同步到门禁…' : syncError + '，点击重试' }}</text>
          </view>

          <button
            class="cu-btn change-btn"
            :style="{
              background: hasSelection && !syncing ? theme.colorAccent : theme.bgInput,
              color: hasSelection && !syncing ? '#fff' : theme.textSecondary
            }"
            @tap="rotatePassword"
          >{{ syncing ? '同步中…' : '换一个密码' }}</button>
        </view>
      </view>
    </scroll-view>

    <!-- 底部横幅广告（Taku）：常驻页面底部，placementId 为空/开关全关时自动隐藏 -->
    <view class="ad-section" v-if="bannerAdId">
      <view class="ad-divider"></view>
      <view class="ad-view">
        <taku-banner :placement-id="bannerAdId"></taku-banner>
      </view>
    </view>
  </view>
</template>

<script setup>
import { ref, getCurrentInstance, computed, onMounted, onUnmounted } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useThemeVars } from '@/utils/themeConfig.js'
import { formatDoorLocation, formatDoorName } from '@/utils/deviceDisplayUtils.js'

const { proxy } = getCurrentInstance()
const userStore = proxy.$store.user.useUserStore()
const themeStore = proxy.$store.theme.useThemeStore()
const deviceApi = proxy.$api.device

// 主题变量
const theme = computed(() => useThemeVars(themeStore.isDark()))

const navbarHeight = ref(0)

// ===== 住户密码：有效期固定 15 天，到期自动轮换，并绑定所选设备 =====
const VALID_DAYS = 15
const DAY_MS = 24 * 60 * 60 * 1000
const STORAGE_KEY = `fuyou_resident_password_${userStore.userId || 'guest'}`

const password = ref('')
const startAt = ref(0)
const deviceList = ref([])
const syncing = ref(false)
const syncError = ref('')

const selectedDevices = computed(() => deviceList.value.filter(item => item.selected))
// 一个选项可能对应多台门禁（同小区/同单元），这里展开成真实的 door_id 列表
const selectedIds = computed(() => {
  const ids = new Set()
  deviceList.value.forEach(group => {
    if (!group.selected) return
    group.doorIds.forEach(id => ids.add(String(id)))
  })
  return Array.from(ids)
})
const hasSelection = computed(() => selectedIds.value.length > 0)
const expireAt = computed(() => (startAt.value ? startAt.value + VALID_DAYS * DAY_MS : 0))
const expireDateText = computed(() => (expireAt.value ? formatDate(expireAt.value) : '——'))
// 未选择门禁时不展示密码，避免用户误以为已生效
const displayPassword = computed(() => (hasSelection.value && password.value ? password.value : '——'))

let syncTimer = null
// 当前生效密码行的 temp_id（t_temp_key.temp_id），用于吊销与清理历史行；0 表示未知
let currentTempId = 0

function pad(n) {
  return String(n).padStart(2, '0')
}

// YYYY-MM-DD
function formatDate(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// YYYY-MM-DD HH:mm:ss（与 uptempkey 接口约定的时间格式一致）
function formatDateTime(ts) {
  const d = new Date(ts)
  return `${formatDate(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// 6 位数字密码（首位非 0，避免 parseInt 丢位）
function generatePassword() {
  return String(Math.floor(100000 + Math.random() * 900000))
}

// 兼容 '2026-12-10 10:00:00' / 秒级时间戳 / 毫秒时间戳
function toTimestamp(value) {
  if (!value) return 0
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value
  const ts = new Date(String(value).replace(/-/g, '/')).getTime()
  return Number.isFinite(ts) ? ts : 0
}

function parseDoorIds(value) {
  if (!value) return []
  return String(value).split(',').map(item => item.trim()).filter(Boolean)
}

// ===== 本地缓存：{ password, startAt, doorIds, synced } =====
// synced 标记"上次是否已成功下发"，用于避免每次进页面都重复提交
function loadCached() {
  try {
    const cached = uni.getStorageSync(STORAGE_KEY)
    if (cached && cached.password && cached.startAt) return cached
  } catch (e) {
    console.error('读取本地住户密码失败:', e)
  }
  return null
}

function saveCached(synced = false) {
  try {
    uni.setStorageSync(STORAGE_KEY, {
      password: password.value,
      startAt: startAt.value,
      doorIds: selectedIds.value,
      tempId: currentTempId,
      synced
    })
  } catch (e) {
    console.error('缓存住户密码失败:', e)
  }
}

function isCacheValid(cached) {
  return !!cached && Date.now() < Number(cached.startAt) + VALID_DAYS * DAY_MS
}

// ===== 设备列表 =====
// 同一小区 / 同一单元往往挂多台门禁（大门、单元门），接口会逐台返回；
// 这里先按 door_id 去重，再按「小区 + 单元 + 显示名」合并成一个选项，
// 避免出现多个一模一样的「幸福小区」让人无从选择。
async function getDeviceList() {
  if (!userStore.userId) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    return
  }
  try {
    const res = await deviceApi.getRemoteOpenDoorList(userStore.userId)
    const list = res && Array.isArray(res.data) ? res.data : []
    const seen = new Set()
    const groups = []
    const groupMap = new Map()
    list.forEach(item => {
      const doorId = String(item.door_id || '').trim()
      if (!doorId || seen.has(doorId)) return
      seen.add(doorId)
      const name = formatDoorName(item)
      const key = [item.comm_name, item.unit_name, item.floor_name, name]
        .map(value => String(value || '').trim())
        .join('|')
      let group = groupMap.get(key)
      if (!group) {
        group = { id: key, name, location: formatDoorLocation(item), doorIds: [], selected: false }
        groupMap.set(key, group)
        groups.push(group)
      }
      group.doorIds.push(doorId)
    })
    deviceList.value = groups
  } catch (e) {
    console.error('获取设备列表失败:', e)
    uni.showToast({ title: '获取设备列表失败', icon: 'none' })
  }
}

// 按传入的 doorIds 恢复勾选；只要该选项覆盖到任意一台已授权的门就视为选中
function applySelection(doorIds) {
  const ids = new Set((Array.isArray(doorIds) ? doorIds : []).map(String))
  deviceList.value.forEach(group => {
    group.selected = group.doorIds.some(id => ids.has(String(id)))
  })
}

// ===== 后端查询（openSQL 直查 t_temp_key）：换机 / 清缓存 / 多端找回密码 =====
async function fetchRemoteKey() {
  try {
    const res = await deviceApi.getTempKey({ userId: userStore.userId })
    const rows = res && Array.isArray(res.data) ? res.data : []
    if (!rows.length) return null
    const row = rows[0]
    const pwd = row.temp_key ?? row.tempkey ?? row.password
    const start = toTimestamp(row.begin_time || row.start_time || row.startTime)
    const end = toTimestamp(row.end_time || row.endTime)
    if (!pwd || !start || !end || Date.now() >= end) return null
    return {
      password: String(pwd),
      startAt: start,
      doorIds: parseDoorIds(row.door_ids || row.doorIds || row.door_id || row.doorPhoneId),
      tempId: Number(row.temp_id) || 0
    }
  } catch (e) {
    // openSQL 通道异常（网络/权限）：静默回退到本地缓存
    console.warn('查询住户密码失败:', e)
    return null
  }
}

// 列出本用户近期的密码行 id：下发成功后据此把历史行软失效，避免旧密码继续开门
async function listTempIds() {
  try {
    const res = await deviceApi.getTempKeyIds(userStore.userId)
    const rows = res && Array.isArray(res.data) ? res.data : []
    return rows.map(item => Number(item.temp_id)).filter(Boolean)
  } catch (e) {
    return []
  }
}

// 把本用户除 keepTempId 外的历史密码行全部软失效（只改 end_time，不删数据）
async function expireStaleKeys(keepTempId) {
  const ids = await listTempIds()
  const keep = Number(keepTempId) || 0
  const stale = ids.filter(id => id && id !== keep)
  if (stale.length) await deviceApi.expireTempKeys(stale)
}

// ===== 后端软失效（openSQL 改 end_time）：取消设备时让当前密码立即失效，随后重建 =====
async function revokeDoors(ids) {
  if (!ids.length) return
  // end_time 是整条密码行的字段，无法只对某一台门生效：
  // 先把当前行整体软失效，300ms 后的 scheduleSync 会用只含剩余门禁的新行重建
  if (!currentTempId) return
  try {
    await deviceApi.expireTempKeys([currentTempId])
  } catch (e) {
    console.warn('住户密码软失效失败:', e)
  }
}

// 把当前密码下发到选中的设备（沿用临时密钥接口：15 天有效、不限次数）
async function syncPassword() {
  if (!hasSelection.value || !password.value || !startAt.value) {
    syncError.value = ''
    return false
  }
  // 上一次同步还在进行时不再并发提交，避免重复插行 / 互相覆盖
  if (syncing.value) return true
  syncing.value = true
  syncError.value = ''
  // 本次下发前先把历史密码行全部软失效（只改 end_time，不删数据）。
  // 原因：后端 uptempkey 在该用户已存在生效密码时会拒绝再次下发（返回空 → code=1），
  // 必须先让旧行失效，新密码才能写入。
  const staleTempIds = await listTempIds()
  if (currentTempId && !staleTempIds.includes(currentTempId)) staleTempIds.push(currentTempId)
  if (staleTempIds.length) await deviceApi.expireTempKeys(staleTempIds)

  const buildPayload = () => ({
    doorPhoneId: selectedIds.value.join(',') + ',',
    userId: userStore.userId,
    startTime: formatDateTime(startAt.value),
    endTime: formatDateTime(expireAt.value),
    times: -1,
    tempkey: parseInt(password.value, 10)
  })

  try {
    let saved
    try {
      saved = await deviceApi.saveTempKey(buildPayload(), { showLoading: false })
    } catch (err) {
      // 454 = 唯一键重复：同一密码已存在（变更适用设备时用同一密码重复下发会撞唯一索引）。
      // 不删任何数据，改为换一个新密码把全部已选门一次性重新下发。
      if (String(err && (err.code ?? err.Code)) === '454') {
        password.value = generatePassword()
        startAt.value = Date.now()
        saved = await deviceApi.saveTempKey(buildPayload(), { showLoading: false })
      } else {
        throw err
      }
    }
    // 兼容后端返回数字 0 或字符串 '0'
    if (saved && String(saved.code) === '0') {
      // 回查最新密码行：temp_id 自增，最大的就是本次刚写入的那条
      const after = await listTempIds()
      const newTempId = after.length ? Math.max(...after) : 0
      if (newTempId) currentTempId = newTempId
      saveCached(true)
      return true
    }
    syncError.value = '密码同步失败'
    return false
  } catch (e) {
    console.error('住户密码下发失败:', e)
    // 把后端原始提示展示出来，避免只给一句笼统的“请检查网络”
    const code = e && (e.code ?? e.Code)
    const detail = (e && (e.msg || e.message)) || ''
    syncError.value = detail
      ? `密码同步失败（${code ?? '-'}）：${detail}`
      : '密码同步失败，请检查网络'
    return false
  } finally {
    syncing.value = false
  }
}

// 失败重试：成功后给一次明确反馈，避免用户不知道已经生效
async function retrySync() {
  if (syncing.value) return
  const ok = await syncPassword()
  if (ok) uni.showToast({ title: '同步成功', icon: 'success' })
}

function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    if (syncing.value) {
      // 上一次同步还没结束，等它完成后再提交最新选择
      scheduleSync()
      return
    }
    syncPassword()
  }, 300)
}

async function toggleSelection(id) {
  const item = deviceList.value.find(group => String(group.id) === String(id))
  if (!item) return
  item.selected = !item.selected
  deviceList.value = [...deviceList.value]

  if (item.selected) {
    // 首次选择门禁才生成密码并启动 15 天计时
    ensurePassword()
  } else {
    // 取消勾选：先把该选项包含的所有门从密码的适用列表里摘掉，避免旧权限残留
    await revokeDoors(item.doorIds)
  }

  syncError.value = ''
  if (!hasSelection.value) {
    // 明确告知"已无生效门禁"，而不是静默失联
    uni.showToast({ title: '未选择适用门禁，密码暂不生效', icon: 'none' })
    return
  }
  scheduleSync()
}

function ensurePassword() {
  if (password.value && startAt.value) return
  password.value = generatePassword()
  startAt.value = Date.now()
  saveCached(false)
}

// 换一个密码：重新生成 + 重新下发 + 弹分享文案
async function rotatePassword() {
  if (!hasSelection.value) {
    uni.showToast({ title: '请先选择适用门禁', icon: 'none' })
    return
  }

  const oldPassword = password.value
  const oldStartAt = startAt.value
  password.value = generatePassword()
  startAt.value = Date.now()

  const ok = await syncPassword()
  if (!ok) {
    // 下发失败回滚：不把本地新密码当已生效，避免与后端不一致
    password.value = oldPassword
    startAt.value = oldStartAt
    saveCached(false)
    return
  }
  showShareModal()
}

function showShareModal() {
  const locations = selectedDevices.value
    .map(item => item.location || item.name)
    .filter(Boolean)
    .join('、')
  const message = `住户密码\n适用位置：${locations}\n有效期：${VALID_DAYS} 天（${formatDateTime(startAt.value)} 至 ${formatDateTime(expireAt.value)}）\n开门密码：${password.value}`

  uni.showModal({
    title: '住户密码',
    content: message,
    showCancel: true,
    cancelText: '关闭',
    confirmText: '复制内容',
    success: (res) => {
      if (!res.confirm) return
      uni.setClipboardData({
        data: message,
        success: () => uni.showToast({ title: '已复制', icon: 'success' })
      })
    }
  })
}

const copyPassword = () => {
  if (!hasSelection.value || !password.value) return
  uni.setClipboardData({
    data: password.value,
    success: () => {
      uni.showToast({ title: '密码已复制', icon: 'none' })
    }
  })
}

async function bootstrap() {
  if (!userStore.userId) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    return
  }
  await getDeviceList()

  const cached = loadCached()
  if (cached && isCacheValid(cached)) {
    password.value = String(cached.password)
    startAt.value = Number(cached.startAt)
    currentTempId = Number(cached.tempId) || 0
    applySelection(cached.doorIds)
    // 服务端优先：别的设备换过密码或改过适用门禁时，本地缓存可能是旧的
    const latest = await fetchRemoteKey()
    if (latest && latest.password) {
      password.value = latest.password
      startAt.value = latest.startAt
      currentTempId = latest.tempId || 0
      applySelection(latest.doorIds.length ? latest.doorIds : cached.doorIds)
      saveCached(true)
      // 后台把其它历史行软失效（不 await，不阻塞页面）
      expireStaleKeys(currentTempId)
      return
    }
    // 上次未同步成功才补发，避免每次进页面都重复提交
    if (hasSelection.value && !cached.synced) await syncPassword()
    return
  }

  // 本地无有效缓存：先尝试从后端找回（换机 / 清缓存 / 多端）
  const remote = await fetchRemoteKey()
  if (remote) {
    password.value = remote.password
    startAt.value = remote.startAt
    currentTempId = remote.tempId || 0
    applySelection(remote.doorIds)
    saveCached(true)
    expireStaleKeys(currentTempId)
    return
  }

  // 都没有：不默认全选、不提前启动 15 天计时，等用户选择门禁
  password.value = ''
  startAt.value = 0
  applySelection([])
}

onMounted(() => {
  bootstrap()
})

onUnmounted(() => {
  if (syncTimer) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
})

onLoad(() => {
  // 加载主题设置
  themeStore.loadTheme()

  // 计算导航栏高度
  const systemInfo = uni.getSystemInfoSync()
  const statusBarHeight = systemInfo.statusBarHeight || 0
  // #ifdef MP-WEIXIN
  const menuButtonInfo = uni.getMenuButtonBoundingClientRect()
  navbarHeight.value = statusBarHeight + menuButtonInfo.height + (menuButtonInfo.top - statusBarHeight) * 2
  // #endif
  // #ifdef APP-PLUS || H5
  navbarHeight.value = statusBarHeight + 44
  // #endif
})

// ===== Taku 底部横幅广告位 ID（空/全关时不展示；随广告开关自动响应更新） =====
import { computed as __takuComputed, getCurrentInstance as __takuGci } from 'vue'
const __takuInst = __takuGci()
const __takuAdStore = __takuInst.proxy.$store.ad.useAdStore()
const bannerAdId = __takuComputed(() => __takuAdStore.getBannerAdId())
</script>

<style scoped>
@import '@/static/fonts/iconfont.css';

.container {
  width: 100%;
  min-height: 100vh;
  position: relative;
  overflow: hidden;
}

.ambient-bg {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  pointer-events: none;
  z-index: 0;
  background:
    radial-gradient(circle at 20% 20%, hsla(200, 80%, 50%, 0.15), transparent 40%),
    radial-gradient(circle at 80% 80%, hsla(280, 60%, 40%, 0.1), transparent 40%);
}

.scroll-content {
  height: 100vh;
  box-sizing: border-box;
  position: relative;
  z-index: 1;
}

.page-content {
  padding: 40rpx 32rpx 60rpx;
}

.section-title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  margin: 10rpx 0 20rpx 8rpx;
}

.device-list {
  display: flex;
  flex-wrap: wrap;
  margin-bottom: 10rpx;
}

.device-item {
  width: 50%;
  padding: 0 10rpx 20rpx;
  box-sizing: border-box;
}

.device-btn {
  width: 100%;
  height: 84rpx;
  padding: 0 20rpx;
  font-size: 26rpx;
  font-weight: 500;
  line-height: 84rpx;
  border-radius: 12rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.device-empty {
  display: block;
  font-size: 26rpx;
  padding: 0 8rpx 20rpx;
}

.device-tip {
  display: block;
  font-size: 24rpx;
  padding: 0 8rpx 24rpx;
}

.psw-card {
  border-radius: 24rpx;
  padding: 60rpx 40rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.psw-label {
  font-size: 28rpx;
  font-weight: 500;
  opacity: 0.8;
}

.psw-value {
  margin-top: 24rpx;
  font-size: 72rpx;
  font-weight: 800;
  letter-spacing: 10rpx;
  font-family: PingFang SC, PingFang SC;
}

.psw-hint {
  margin-top: 12rpx;
  font-size: 22rpx;
  opacity: 0.7;
}

.psw-divider {
  width: 100%;
  height: 2rpx;
  margin: 48rpx 0 16rpx;
}

.psw-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 0;
}

.psw-row-label {
  font-size: 28rpx;
}

.psw-row-value {
  font-size: 30rpx;
  font-weight: 600;
}

.sync-status {
  width: 100%;
  padding: 16rpx 0 0;
}

.sync-text {
  font-size: 24rpx;
  color: #ef4444;
  text-align: center;
  display: block;
}

.change-btn {
  margin-top: 40rpx;
  width: 100%;
  height: 88rpx;
  font-size: 30rpx;
  font-weight: 600;
  line-height: 88rpx;
  border-radius: 16rpx;
}
</style>

<!-- Non-scoped styles -->
<style>
/* ===== Taku 底部横幅广告 ===== */
.ad-section {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  width: 100%;
  box-sizing: border-box;
  background: #ffffff;
  box-shadow: 0 -6rpx 20rpx rgba(31, 48, 152, 0.08);
}

.ad-section .ad-divider {
  height: 2rpx;
  background: #eeeeee;
}

.ad-section .ad-view {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 120rpx;
  padding: 8rpx 0;
}

/* Tab 页：横幅悬浮在自定义 tabbar（高100rpx+安全区）上方 */
.ad-section.ad-tab {
  bottom: calc(100rpx + env(safe-area-inset-bottom));
  box-shadow: 0 -4rpx 16rpx rgba(31, 48, 152, 0.12);
}
</style>
