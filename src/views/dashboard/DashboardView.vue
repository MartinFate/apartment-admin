<template>
  <div>
    <div class="dash-header">
      <h1 class="page-title">工作台</h1>
      <a-button type="primary" @click="goNewCheckIn">
        <template #icon><PlusOutlined /></template>
        办理新入住
      </a-button>
    </div>

    <div class="todo-grid">
      <div class="todo-card todo-overdue" @click="filterDue('overdue')">
        <div class="todo-label">房租已逾期</div>
        <div class="todo-value">{{ overdueCount }}</div>
        <div class="todo-hint">需处理 · 点击查看</div>
      </div>
      <div class="todo-card todo-soon" @click="filterDue('soon')">
        <div class="todo-label">7 天内房租到期</div>
        <div class="todo-value">{{ dueSoonCount }}</div>
        <div class="todo-hint">需处理 · 点击查看</div>
      </div>
    </div>
    <div class="stat-strip">
      <span>房源 <b>{{ summary.roomCount ?? 0 }}</b></span>
      <span>在住 <b>{{ summary.tenantCount ?? 0 }}</b></span>
      <span>空置 <b>{{ summary.empty ?? 0 }}</b></span>
      <span>门店 <b>{{ summary.storeCount ?? 0 }}</b></span>
      <span class="stat-strip-note">点击上方卡片筛选下方明细</span>
    </div>

    <a-card :title="`当前在住（${rentDueList.length}）`" class="panel-card">
      <template #extra>
        <a-radio-group v-model:value="dueFilter" button-style="solid" size="small">
          <a-radio-button value="all">全部</a-radio-button>
          <a-radio-button value="overdue">已逾期</a-radio-button>
          <a-radio-button value="soon">7 天内</a-radio-button>
        </a-radio-group>
      </template>
      <a-table
        :columns="dueColumns"
        :data-source="filteredDueList"
        :loading="loading"
        :pagination="{ pageSize: 10, showTotal: (total) => `共 ${total} 条`, showSizeChanger: false }"
        row-key="id"
        size="middle"
        class="due-table"
        :scroll="{ x: 'max-content' }"
      >
        <template #emptyText>
          <span class="table-empty">暂无符合条件的在住租户。</span>
        </template>
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'">
            <a @click="() => goTenant(record)">{{ record.name }}</a>
          </template>
          <template v-else-if="column.key === 'roomNo'">
            <a v-if="record.roomId" @click="() => goRoom(record)">{{ record.roomNo }}</a>
            <span v-else>{{ record.roomNo }}</span>
          </template>
          <template v-else-if="column.key === 'rentDueDate'">
            <a-date-picker
              v-if="editingDueId === record.id"
              :value="record.rentDueDate"
              value-format="YYYY-MM-DD"
              size="small"
              style="width: 144px"
              @change="(val) => onDueDateChange(record, val)"
            />
            <span v-else class="due-date-cell" :title="'点击修改到期日'" @click="editingDueId = record.id">
              {{ record.rentDueDate || '-' }} <EditOutlined class="due-edit-icon" />
            </span>
          </template>
          <template v-else-if="column.key === 'status'">
            <a-tag :color="dueInfo(record.rentDueDate).color" class="status-tag">
              {{ dueInfo(record.rentDueDate).text }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'action'">
            <a-space :size="12">
              <a @click="() => sendReminder(record)">发提醒</a>
              <a @click="() => openCollect(record)">收款</a>
              <a-popconfirm
                title="确认办理退房？"
                description="退房后该房间将置为「待清扫」"
                ok-text="确认退房"
                cancel-text="取消"
                @confirm="() => checkout(record)"
              >
                <a-button type="text" danger size="small">退房</a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </a-card>

    <!-- 房租收缴确认框 -->
    <a-modal
      v-model:open="payModalOpen"
      :title="utilityOnly ? '水电费收缴' : '房租收缴'"
      @ok="confirmPay"
      @cancel="payModalOpen = false"
      :confirm-loading="paying"
      :ok-text="utilityOnly ? '确认收取水电费' : '确认收款'"
      cancel-text="取消"
      :width="isMobile ? '94vw' : 520"
    >
      <a-descriptions :column="isMobile ? 1 : 2" size="small" bordered class="pay-desc">
        <a-descriptions-item label="租户">{{ payForm.tenantName }}</a-descriptions-item>
        <a-descriptions-item label="所属门店">{{ payForm.storeName }}</a-descriptions-item>
        <a-descriptions-item label="入住房间">{{ payForm.roomNo }}</a-descriptions-item>
        <a-descriptions-item label="本期到期日">{{ payForm.oldDue }}</a-descriptions-item>
      </a-descriptions>

      <a-form layout="vertical">
        <a-form-item label="收取房租（元）" extra="填 0 并选择水/电计费方式 = 本次只收水电费，不修改房租到期日">
          <a-input-number v-model:value="payForm.rentAmount" :min="0" :precision="0" style="width: 100%" />
        </a-form-item>
        <a-form-item v-if="!utilityOnly" label="房租延期至（默认按本期到期日 +1 个月）">
          <a-date-picker v-model:value="payForm.newDue" value-format="YYYY-MM-DD" style="width: 100%" />
          <div v-if="payForm.newDue && payForm.newDue < TODAY" class="form-warning">
            本期已逾期超过一个月，顺延后仍是过去日期，请按实际补缴期数手动调整。
          </div>
        </a-form-item>
        <a-alert
          v-else
          type="info"
          show-icon
          style="margin-bottom: 16px"
          message="本次房租为 0，仅收取水电费；房租到期日保持不变。"
        />
        <a-form-item label="收款日期">
          <a-date-picker v-model:value="payForm.paidAt" value-format="YYYY-MM-DD" style="width: 100%" />
        </a-form-item>

        <div class="section-label">水电费</div>

        <!-- 水费：独立选择计费方式（不计 / 抄表 / 包月） -->
        <div class="fee-block">
        <a-form-item label="水费计费方式">
          <a-radio-group v-model:value="payForm.waterMode" button-style="solid">
            <a-radio-button value="">不计水费</a-radio-button>
            <a-radio-button value="meter">按抄表</a-radio-button>
            <a-radio-button value="flat">包月</a-radio-button>
          </a-radio-group>
        </a-form-item>
        <template v-if="payForm.waterMode === 'meter'">
          <a-alert
            type="info"
            show-icon
            style="margin-bottom: 12px"
            :message="`上次抄表（${payForm.meterDate || '未记录'}）：水 ${payForm.lastWater}`"
          />
          <a-row :gutter="12">
            <a-col :span="12">
              <a-form-item label="水表本次读数">
                <a-input-number v-model:value="payForm.waterReading" :min="0" :precision="1" style="width: 100%" />
              </a-form-item>
            </a-col>
            <a-col :span="12">
              <a-form-item label="水单价（元）">
                <a-input-number v-model:value="payForm.waterPrice" :min="0" :precision="2" style="width: 100%" />
              </a-form-item>
            </a-col>
          </a-row>
          <div class="fee-line">
            用水 {{ waterUsage }} × ¥{{ payForm.waterPrice }} = <b>¥{{ money(waterFeeCalc) }}</b>
          </div>
        </template>
        <template v-else-if="payForm.waterMode === 'flat'">
          <a-form-item label="水费（元）">
            <a-input-number v-model:value="payForm.waterFee" :min="0" :precision="2" style="width: 100%" />
          </a-form-item>
        </template>
        </div>

        <!-- 电费：独立选择计费方式（不计 / 抄表 / 包月） -->
        <div class="fee-block">
        <a-form-item label="电费计费方式">
          <a-radio-group v-model:value="payForm.electricityMode" button-style="solid">
            <a-radio-button value="">不计电费</a-radio-button>
            <a-radio-button value="meter">按抄表</a-radio-button>
            <a-radio-button value="flat">包月</a-radio-button>
          </a-radio-group>
        </a-form-item>
        <template v-if="payForm.electricityMode === 'meter'">
          <a-alert
            type="info"
            show-icon
            style="margin-bottom: 12px"
            :message="`上次抄表（${payForm.meterDate || '未记录'}）：电 ${payForm.lastElectricity}`"
          />
          <a-row :gutter="12">
            <a-col :span="12">
              <a-form-item label="电表本次读数">
                <a-input-number v-model:value="payForm.electricityReading" :min="0" :precision="1" style="width: 100%" />
              </a-form-item>
            </a-col>
            <a-col :span="12">
              <a-form-item label="电单价（元）">
                <a-input-number v-model:value="payForm.electricityPrice" :min="0" :precision="2" style="width: 100%" />
              </a-form-item>
            </a-col>
          </a-row>
          <div class="fee-line">
            用电 {{ electricityUsage }} × ¥{{ payForm.electricityPrice }} = <b>¥{{ money(electricityFeeCalc) }}</b>
          </div>
        </template>
        <template v-else-if="payForm.electricityMode === 'flat'">
          <a-form-item label="电费（元）">
            <a-input-number v-model:value="payForm.electricityFee" :min="0" :precision="2" style="width: 100%" />
          </a-form-item>
        </template>
        </div>

        <a-form-item label="备注">
          <a-input v-model:value="payForm.remark" placeholder="如：微信转账 / 现金" />
        </a-form-item>
      </a-form>
      <div class="total-line">
        <span class="total-label">本次应收合计</span>
        <b>¥{{ money(totalPay) }}</b>
        <span v-if="utilityFee > 0" class="total-sub">
          房租 ¥{{ money(payForm.rentAmount) }} + 水电 ¥{{ money(utilityFee) }}
          <template v-if="utilityOnly"> · 房租到期日不变</template>
        </span>
      </div>
    </a-modal>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'ant-design-vue'
import { EditOutlined, PlusOutlined } from '@ant-design/icons-vue'
import { dashboardApi, tenantApi, paymentApi, reminderApi } from '@/api'
import { useIsMobile } from '@/composables/useIsMobile'
import { nextDueDate, localDateStr } from '@/utils/date'

const { isMobile } = useIsMobile()

// 「今天」：用于房租到期状态判定与默认收款日期，取浏览器本地日期
const TODAY = localDateStr()

const router = useRouter()
const loading = ref(false)
const summary = ref({})
const rentDueList = ref([])
const dueFilter = ref('all')
const editingDueId = ref(null)

// 千分位金额，统一人民币展示（¥ 由模板前置）
function money(n) {
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0)
}

const overdueCount = computed(() => rentDueList.value.filter((r) => dueState(r.rentDueDate) === 'overdue').length)
const dueSoonCount = computed(() => rentDueList.value.filter((r) => dueState(r.rentDueDate) === 'soon').length)
const filteredDueList = computed(() => {
  if (dueFilter.value === 'all') return rentDueList.value
  return rentDueList.value.filter((r) => dueState(r.rentDueDate) === dueFilter.value)
})

function filterDue(key) {
  dueFilter.value = key
  editingDueId.value = null
}

const dueColumns = [
  { title: '姓名', dataIndex: 'name', key: 'name', width: 90 },
  { title: '所属门店', dataIndex: 'storeName', key: 'storeName' },
  { title: '入住房间', dataIndex: 'roomNo', key: 'roomNo', width: 80 },
  { title: '入住日期', dataIndex: 'checkInDate', key: 'checkInDate', width: 110 },
  { title: '房租到期日', key: 'rentDueDate', width: 160 },
  { title: '月租(元)', dataIndex: 'rent', key: 'rent', width: 100, align: 'right', customRender: ({ text }) => money(text) },
  { title: '状态', key: 'status', width: 100 },
  { title: '操作', key: 'action', width: 190 }
]

// 状态判定：已超期(红) / 7天内(黄-需关注) / 正常(灰)
function dueState(date) {
  if (!date) return 'none'
  const today = new Date(TODAY)
  const diff = (new Date(date) - today) / 86400000
  if (diff < 0) return 'overdue'
  if (diff <= 7) return 'soon'
  return 'normal'
}
function dueInfo(date) {
  const map = {
    overdue: { color: 'error', text: '已超期' },
    soon: { color: 'warning', text: '7天内' },
    normal: { color: 'default', text: '正常' }
  }
  return map[dueState(date)] || { color: 'default', text: '-' }
}

function goNewCheckIn() {
  router.push('/tenant?create=1')
}

// 点击房号：跳到房源管理并自动打开该房间编辑
function goRoom(record) {
  router.push({ path: '/room', query: { edit: record.roomId } })
}

// 点击入住人：跳到租户管理并自动打开该租户详情
function goTenant(record) {
  router.push({ path: '/tenant', query: { edit: record.id } })
}

// 交完房租后，直接在本列改到期日
async function onDueDateChange(record, val) {
  editingDueId.value = null
  if (!val || val === record.rentDueDate) return
  try {
    await tenantApi.update(record.id, { rentDueDate: val })
    message.success(`已将 ${record.name} 的房租到期日改为 ${val}`)
    load()
  } catch {
    // 失败提示由统一请求拦截器给出，这里只避免未捕获的 Promise 异常
  }
}

// 发站内提醒：防连点 + 后端 60 秒同内容去重兜底
const remindingIds = new Set()
async function sendReminder(record) {
  if (remindingIds.has(record.id)) return
  remindingIds.add(record.id)
  try {
    await reminderApi.send({
      tenantId: record.id,
      tenantName: record.name,
      storeName: record.storeName,
      roomNo: record.roomNo,
      type: 'rent',
      content: `请提醒 ${record.name}（${record.storeName} ${record.roomNo}）于 ${record.rentDueDate} 前缴纳房租 ¥${record.rent}。`
    })
    message.success(`已向「${record.name}」发送站内提醒`)
  } catch {
    // 失败提示由统一请求拦截器给出
  } finally {
    remindingIds.delete(record.id)
  }
}

// 退房：租户置为已退租，房间置为待清扫
async function checkout(record) {
  try {
    await tenantApi.checkout(record.id)
    message.success(`已为「${record.name}」办理退房，房间置为待清扫`)
    load()
  } catch (e) {
    message.error(e?.response?.data?.message || e.message || '退房失败')
  }
}

const payModalOpen = ref(false)
const paying = ref(false)
const payForm = reactive({
  tenantId: null,
  tenantName: '',
  storeId: null,
  storeName: '',
  roomId: null,
  roomNo: '',
  rentAmount: 0,
  oldDue: '',
  newDue: '',
  paidAt: TODAY,
  remark: '',
  // 水电费：水/电各自独立选择计费方式（'' 不计 / 'meter' 按抄表 / 'flat' 包月）
  waterMode: '',
  electricityMode: '',
  lastWater: 0,
  lastElectricity: 0,
  meterDate: '',
  waterReading: null,
  electricityReading: null,
  waterPrice: 0,
  electricityPrice: 0,
  waterFee: 0,
  electricityFee: 0
})

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const waterUsage = computed(() =>
  payForm.waterMode === 'meter'
    ? Math.max(0, round2((Number(payForm.waterReading) || 0) - (Number(payForm.lastWater) || 0)))
    : 0
)
const electricityUsage = computed(() =>
  payForm.electricityMode === 'meter'
    ? Math.max(0, round2((Number(payForm.electricityReading) || 0) - (Number(payForm.lastElectricity) || 0)))
    : 0
)
const waterFeeCalc = computed(() => round2(waterUsage.value * (Number(payForm.waterPrice) || 0)))
const electricityFeeCalc = computed(() =>
  round2(electricityUsage.value * (Number(payForm.electricityPrice) || 0))
)
// 水：抄表用算出的费，包月用手填的费，不计为 0
const waterFeeTotal = computed(() => {
  if (payForm.waterMode === 'meter') return waterFeeCalc.value
  if (payForm.waterMode === 'flat') return round2(Number(payForm.waterFee) || 0)
  return 0
})
const electricityFeeTotal = computed(() => {
  if (payForm.electricityMode === 'meter') return electricityFeeCalc.value
  if (payForm.electricityMode === 'flat') return round2(Number(payForm.electricityFee) || 0)
  return 0
})
const utilityFee = computed(() => round2(waterFeeTotal.value + electricityFeeTotal.value))
const totalPay = computed(() => round2((Number(payForm.rentAmount) || 0) + utilityFee.value))
// 房租填 0 且有水电费 = 本次只收水电费：走独立水电单接口，不顺延房租到期日
const utilityOnly = computed(() => (Number(payForm.rentAmount) || 0) <= 0 && utilityFee.value > 0)

// 默认延期：始终以本期到期日为锚点 + 1 个自然月，逾期缴费不改变每月固定日期（见 @/utils/date）

// 房租收缴：弹出确认框，带出住户信息与默认金额/到期日，可修改后确认
function openCollect(record) {
  Object.assign(payForm, {
    tenantId: record.id,
    tenantName: record.name,
    storeId: record.storeId,
    storeName: record.storeName,
    roomId: record.roomId ?? null,
    roomNo: record.roomNo,
    rentAmount: record.rent,
    oldDue: record.rentDueDate,
    newDue: nextDueDate(record.rentDueDate),
    paidAt: TODAY,
    remark: '',
    waterMode: '',
    electricityMode: '',
    lastWater: record.waterMeter ?? 0,
    lastElectricity: record.electricityMeter ?? 0,
    meterDate: record.meterDate || '',
    waterReading: null,
    electricityReading: null,
    waterPrice: record.waterPrice ?? 0,
    electricityPrice: record.electricityPrice ?? 0,
    waterFee: 0,
    electricityFee: 0
  })
  payModalOpen.value = true
}

async function confirmPay() {
  const rentAmount = Number(payForm.rentAmount) || 0
  // 房租填 0 且有水电费 => 本次只收水电费，不校验延期日、不调用会顺延到期日的收缴接口
  const onlyUtility = rentAmount <= 0 && utilityFee.value > 0
  if (!onlyUtility && !payForm.newDue) {
    message.warning('请选择房租延期日')
    return
  }
  if (!onlyUtility && rentAmount <= 0) {
    message.warning('请输入收取房租金额；若本次只收水电费，请把房租填 0 并选择水/电计费方式')
    return
  }
  // 抄表读数：空值、非数字、负数、倒抄都要拦，与后端 validateUtilityInput 口径一致
  const isBlank = (v) => v === undefined || v === null || v === ''
  if (payForm.waterMode === 'meter') {
    if (isBlank(payForm.waterReading)) {
      message.warning('水费按抄表计费请输入本次水表读数')
      return
    }
    const w = Number(payForm.waterReading)
    if (!Number.isFinite(w) || w < 0) {
      message.warning('水表读数须为不小于 0 的数字')
      return
    }
    if (w < Number(payForm.lastWater || 0)) {
      message.warning('水表本次读数不能小于上次读数')
      return
    }
  }
  if (payForm.electricityMode === 'meter') {
    if (isBlank(payForm.electricityReading)) {
      message.warning('电费按抄表计费请输入本次电表读数')
      return
    }
    const e = Number(payForm.electricityReading)
    if (!Number.isFinite(e) || e < 0) {
      message.warning('电表读数须为不小于 0 的数字')
      return
    }
    if (e < Number(payForm.lastElectricity || 0)) {
      message.warning('电表本次读数不能小于上次读数')
      return
    }
  }
  paying.value = true
  try {
    const utilityPayload = {
      waterMode: payForm.waterMode,
      electricityMode: payForm.electricityMode,
      waterReading: payForm.waterReading,
      electricityReading: payForm.electricityReading,
      waterPrice: payForm.waterPrice,
      electricityPrice: payForm.electricityPrice,
      waterFee: payForm.waterFee,
      electricityFee: payForm.electricityFee
    }
    if (onlyUtility) {
      // 独立水电单：房租 0，不改房租到期日（与收费账单页「水电费收缴」同一接口）
      await paymentApi.create({
        tenantId: payForm.tenantId,
        tenantName: payForm.tenantName,
        storeId: payForm.storeId,
        roomId: payForm.roomId,
        roomNo: payForm.roomNo,
        rentAmount: 0,
        paidAt: payForm.paidAt,
        remark: payForm.remark,
        ...utilityPayload
      })
      message.success(`已收取「${payForm.tenantName}」水电费 ¥${money(utilityFee.value)}，房租到期日不变`)
    } else {
      // 单步原子接口：生成收款记录（含水电费）+ 顺延到期日 + 推进水电表读数
      await tenantApi.collect(payForm.tenantId, {
        rentAmount,
        newDue: payForm.newDue,
        paidAt: payForm.paidAt,
        remark: payForm.remark,
        ...utilityPayload
      })
      const extra = utilityFee.value > 0 ? `（含水电 ¥${money(utilityFee.value)}）` : ''
      message.success(
        `已收取「${payForm.tenantName}」¥${money(totalPay.value)}${extra}，到期日延至 ${payForm.newDue}`
      )
    }
    payModalOpen.value = false
    load()
  } catch (e) {
    message.error(e?.response?.data?.message || e.message || '收款失败')
  } finally {
    paying.value = false
  }
}

async function load() {
  loading.value = true
  try {
    const s = await dashboardApi.summary()
    summary.value = s
    rentDueList.value = s.rentDueList || []
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
/* 顶部：标题 20px/600，主按钮唯一 */
.dash-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 24px;
}
.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.4;
  color: rgba(0, 0, 0, 0.88);
}

/* 待办卡：唯一彩色焦点，状态色承载语义 */
.todo-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
}
.todo-card {
  border-radius: 8px;
  padding: 20px 24px;
  cursor: pointer;
  border: 1px solid transparent;
  transition: border-color 0.2s, box-shadow 0.2s;
}
.todo-card:hover {
  box-shadow: 0 1px 6px -1px rgba(0, 0, 0, 0.08);
}
.todo-overdue { background: #fff1f0; border-color: #ffa39e; }
.todo-soon { background: #fffbe6; border-color: #ffe58f; }
.todo-label { font-size: 14px; line-height: 1.5; }
.todo-overdue .todo-label, .todo-overdue .todo-value { color: #cf1322; }
.todo-soon .todo-label, .todo-soon .todo-value { color: #d48806; }
.todo-value {
  font-size: 30px;
  font-weight: 600;
  line-height: 1.3;
  margin: 8px 0 4px;
}
.todo-hint { font-size: 12px; color: rgba(0, 0, 0, 0.45); }

/* 次要统计：中性深色，不再各自染色 */
.stat-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 24px;
  padding: 16px 0 24px;
  border-bottom: 1px solid #f0f0f0;
  margin-bottom: 16px;
}
.stat-strip > span {
  font-size: 14px;
  color: rgba(0, 0, 0, 0.65);
}
.stat-strip b {
  font-weight: 600;
  font-size: 16px;
  color: rgba(0, 0, 0, 0.88);
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}
.stat-strip-note { margin-left: auto; font-size: 12px; color: rgba(0, 0, 0, 0.45); }

/* 面板与主表 */
.panel-card { border: 1px solid #f0f0f0; border-radius: 8px; }
.due-table :deep(.ant-table-thead > tr > th) { background: #fafafa; font-weight: 500; }
.due-table :deep(.ant-table-cell) { font-variant-numeric: tabular-nums; }
.due-date-cell { cursor: pointer; border-bottom: 1px dashed #d9d9d9; }
.due-edit-icon { margin-left: 4px; color: #bfbfbf; font-size: 12px; }
.due-date-cell:hover .due-edit-icon { color: #1677ff; }
.status-tag { margin: 0; border-radius: 2px; }
.table-empty { color: rgba(0, 0, 0, 0.45); }

/* 收缴弹窗：分区与间距按 8px 栅格 */
.pay-desc { margin-bottom: 24px; }
.section-label {
  font-size: 16px;
  font-weight: 500;
  color: rgba(0, 0, 0, 0.88);
  padding-left: 8px;
  border-left: 3px solid #1677ff;
  margin: 8px 0 16px;
  line-height: 1.5;
}
.fee-block {
  border: 1px solid #f0f0f0;
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 16px;
}
.fee-line {
  font-size: 14px;
  line-height: 1.5;
  color: rgba(0, 0, 0, 0.65);
  background: #fafafa;
  border-radius: 6px;
  padding: 8px 12px;
  margin: 8px 0;
}
.fee-line b { color: rgba(0, 0, 0, 0.88); }
.form-warning {
  margin-top: 8px;
  color: #d48806;
  font-size: 12px;
  line-height: 1.5;
}
.total-line {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding: 16px 0 0;
  border-top: 1px solid #f0f0f0;
  margin-top: 8px;
}
.total-label { font-size: 14px; color: rgba(0, 0, 0, 0.65); }
.total-line b {
  color: rgba(0, 0, 0, 0.88);
  font-size: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.total-sub { font-size: 12px; color: rgba(0, 0, 0, 0.45); }

@media (max-width: 576px) {
  .todo-grid { grid-template-columns: 1fr; }
  .stat-strip-note { margin-left: 0; width: 100%; }
}
</style>
