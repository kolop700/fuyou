import request from '@/utils/request'

const BASE_API = '/yefiot/v1/'

// 添加默认配置
const defaultOptions = {
  showLoading: true
}

// openSQL 通道会把 SQL 字符串直接拼进存储过程执行，外部传入的 ID 必须先转成安全整数
function toIntId(value) {
  const num = parseInt(value, 10)
  return Number.isInteger(num) && num > 0 ? num : 0
}

function toIntIds(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  return list.map(item => toIntId(item)).filter(Boolean)
}

export default {
  // 获取设备列表
  getDoorList(user_id, options = {}) {
    return request({
      url: BASE_API + 'getDoorList/',
      method: 'post',
      data: {
        app_phone_mac: "",
        user_id
      },
      ...defaultOptions,
      ...options
    })
  },

  // 保存快递员申请
  saveCourier(data, options = {}) {
    return request({
      url: '/locker/save_courier', // 直接使用提供的路径
      method: 'post',
      data,
      ...defaultOptions,
      ...options
    })
  },

  // 获取快递员申请记录
  getCourierHistory(userId, page = 1, size = 50, options = {}) {
    return request({
      url: '/locker/qry_courier',
      method: 'get',
      params: { // GET请求使用params
        page,
        size
      },
      ...defaultOptions,
      ...options
    })
  },

  // 发送开门请求
  openDoor(params, options = {}) {
    return request({
      url: BASE_API + 'mqttpost/',
      method: 'post',
      data: params,
      ...defaultOptions,
      ...options
    })
  },

  // 获取单元列表
  getUnitList(data, options = {}) {
    return request({
      url: BASE_API + 'getUnitLike/',
      method: 'post',
      data,
      ...defaultOptions,
      ...options
    })
  },

  // 获取社区列表
  getCommunityList(name = '', options = {}) {
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: {
        sql: `SELECT comm_id, comm_name as unitname FROM t_community WHERE comm_name LIKE ''%${name}%''`
      },
      ...defaultOptions,
      ...options
    })
  },

  // 获取当前用户所属小区列表
  getUserCommunityList(userId, options = {}) {
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: {
        sql: `SELECT * FROM v_room_ad_user WHERE user_id =  ''${userId}''`
      },
      ...defaultOptions,
      ...options
    })
  },

  // 获取房间列表
  getRoomList(unit_id, options = {}) {
    return request({
      url: BASE_API + 'getRoomList/',
      method: 'post',
      data: {
        unit_id
      },
      ...defaultOptions,
      ...options
    })
  },

  // 通过二维码获取单元信息
  getUnitByQRCode(qrCode, options = {}) {
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: {
        sql: `CALL GetUnitNameByQRCode(''${qrCode}'')`
      },
      ...defaultOptions,
      ...options
    })
  },

  // 按扫码值查门设备（fuyou /c?auto= 免授权开门用：不限属主，需门开启 allow_qr_open 二维码开门权限）
  // 注意：t_doorphone 无 liftstr/timegroup 列（多查会整条 SQL 报错）；15 位 IMEI 批次门 door_qr_code 常为空，靠 door_mac 兜底
  getDoorByScanCode(code, options = {}) {
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: {
        sql: `SELECT door_id, door_type, door_mac, door_name FROM t_doorphone WHERE (door_qr_code = ''${code}'' OR door_mac = ''${code}'') AND allow_qr_open = 1 LIMIT 1`
      },
      ...defaultOptions,
      ...options
    })
  },

  // 获取远程开门设备列表
  getRemoteOpenDoorList(userId, options = {}) {
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: {
        sql: `CALL get_remote_open_door_list('''',${userId})`
      },
      ...defaultOptions,
      ...options
    })
  },

  // 保存临时密钥
  saveTempKey(params, options = {}) {
    return request({
      url: BASE_API + 'uptempkey/',
      method: 'post',
      data: params,
      ...defaultOptions,
      ...options
    })
  },

  // ===== 住户密码（临时密钥）：走 openSQL 通道直连 t_temp_key / t_temp_key_door =====
  // 表结构：t_temp_key(temp_id, temp_key, user_id, timescount, begin_time, end_time)
  //         t_temp_key_door(temp_id, door_id)
  // 查询该用户最新一条仍在有效期内的密码（换机 / 清缓存 / 多端找回都靠它）
  getTempKey(params, options = {}) {
    const userId = toIntId(params.userId)
    if (!userId) return Promise.resolve({ code: '0', data: [] })
    const sql = `SELECT k.temp_id, k.temp_key, k.user_id, k.timescount, k.begin_time, k.end_time, GROUP_CONCAT(d.door_id) AS door_ids FROM t_temp_key k LEFT JOIN t_temp_key_door d ON d.temp_id = k.temp_id WHERE k.user_id = ${userId} AND k.end_time > NOW() GROUP BY k.temp_id, k.temp_key, k.user_id, k.timescount, k.begin_time, k.end_time ORDER BY k.temp_id DESC LIMIT 1`
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: { sql },
      showLoading: false,
      silent: true,
      ...options
    })
  },

  // 列出该用户近期的密码行 temp_id（用于清理历史行，避免旧密码仍能开门）
  getTempKeyIds(userId, options = {}) {
    const uid = toIntId(userId)
    if (!uid) return Promise.resolve({ code: '0', data: [] })
    const sql = `SELECT temp_id FROM t_temp_key WHERE user_id = ${uid} ORDER BY temp_id DESC LIMIT 50`
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: { sql },
      showLoading: false,
      silent: true,
      ...options
    })
  },

  // 软失效（不删任何数据）：把密码行的 end_time 改成 1 秒前，checkTempPsw 立即查不到，旧密码即刻失效
  // 入参：tempIds（数组或逗号串）
  // 注意：UPDATE 返回空结果会被 post.php 误判成 code=1，这里直接容错成 resolve
  expireTempKeys(tempIds, options = {}) {
    const ids = toIntIds(tempIds)
    if (!ids.length) return Promise.resolve({ code: '0', data: [] })
    const sql = `UPDATE t_temp_key SET end_time = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE temp_id IN (${ids.join(',')})`
    return request({
      url: BASE_API + 'openSQL/',
      method: 'post',
      data: { sql },
      showLoading: false,
      silent: true,
      ...options
    }).catch(() => null)
  },

  // 验证访客密码
  checkTempPassword(params, options = {}) {
    return request({
      url: BASE_API + 'checkTempPsw/',
      method: 'post',
      data: {
        OpenPassword: params.password,
        qrcode: params.deviceNumber,
        sn: params.sn
      },
      ...defaultOptions,
      ...options
    })
  },

  // 访客密码开门
  tempPasswordOpen(params, options = {}) {
    return request({
      url: BASE_API + 'temppswOpen/',
      method: 'post',
      data: {
        openid: "0",
        qrcode: params.deviceNumber,
        sn: params.sn
      },
      ...defaultOptions,
      ...options
    })
  }
} 
