<template>
  <div>
    <div class="page-toolbar">
      <span class="page-title">收费账单</span>
      <a-space wrap>
        <a-month-picker
          v-model:value="filterMonth"
          placeholder="选择月份查看"
          value-format="YYYY-MM"
          :allow-clear="true"
          @change="fetch"
        />
        <a-select
          v-model:value="filterStore"
          placeholder="按门店筛选"
          style="width: 180px"
          allow-clear
          @change="fetch"
        >
          <a-select-option v-for="s in stores" :key="s.id" :value="s.id">
            {{ s.name }}
          </a-select-option>
        </a-select>
        <a-input-search
          v-model:value="keyword"
          placeholder="搜索单号/租户/房号"
          style="width: 220px"
          allow-clear
          @search="fetch"
        />
        <a-button type="primary" :loading="utilityLoading" @click="openUtility">水电费收缴</a-button>
      </a-space>
    </div>

      <div class="stat-strip">
        <span>查看月份 <b>{{ filterMonth || '全部' }}</b></span>
        <span>收款笔数 <b>{{ list.length }}</b></span>
        <span>合计金额 <b class="stat-amount">¥{{ money(totalAmount) }}</b></span>
      </div>
      <a-card size="small" class="subtotal-card" v-if="monthlyByStore.length">
        <div class="subtotal-title">按门店小计</div>
        <div class="subtotal-list">
          <span v-for="s in monthlyByStore" :key="s.store" class="subtotal-item">
            {{ s.store }}：<b>¥{{ money(s.amount) }}</b>（{{ s.count }} 笔）
          </span>
        </div>
      </a-card>

    <a-table
      :columns="columns"
      :data-source="list"
      :loading="loading"
      row-key="id"
      :pagination="{ pageSize: 10 }"
      size="middle"
      :scroll="{ x: 'max-content' }"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'type'">
          <a-tag :color="paymentType(record).color" class="status-tag">{{ paymentType(record).text }}</a-tag>
        </template>
        <template v-else-if="column.key === 'amount'">
          <span class="amount-cell">¥{{ money(record.amount) }}</span>
        </template>
        <template v-else-if="column.key === 'utility'">
          <template v-if="hasUtility(record)">
            <div class="utility-line">
              水 ¥{{ money(record.waterFee) }}（{{ record.waterUsage }}）
              <span class="u-mode">{{ modeText(record.waterMode || record.utilityMode) }}</span>
            </div>
            <div class="utility-line">
              电 ¥{{ money(record.electricityFee) }}（{{ record.electricityUsage }}）
              <span class="u-mode">{{ modeText(record.electricityMode || record.utilityMode) }}</span>
            </div>
          </template>
          <span v-else class="cell-empty">—</span>
        </template>
        <template v-else-if="column.key === 'period'">
          <div class="due-new">{{ record.rentNewDue || '—' }}</div>
          <div v-if="record.rentOldDue || record.rentNewDue" class="due-range">
            起 {{ record.rentOldDue || '—' }} → 止 {{ record.rentNewDue || '—' }}
          </div>
        </template>
        <template v-else-if="column.key === 'action'">
          <a @click="openDetail(record)">查看详情</a>
        </template>
      </template>

      <template #emptyText>
        <span class="cell-empty">暂无收款记录。可点击上方「水电费收缴」，或在「工作台」当前在住里点击「房租收缴」生成。</span>
      </template>
    </a-table>

    <!-- 独立水电费收缴：不经过房租收缴接口，不修改房租到期日 -->
    <a-modal
      v-model:open="utilityOpen"
      title="水电费收缴"
      :width="680"
      :confirm-loading="utilitySaving"
      ok-text="确认收款"
      cancel-text="取消"
      @ok="submitUtility"
    >
      <a-form layout="vertical">
        <a-form-item label="在住租户" required>
          <a-select
            v-model:value="utilityForm.tenantId"
            :options="tenantOptions"
            show-search
            option-filter-prop="label"
            placeholder="搜索并选择租户"
            @change="onUtilityTenantChange"
          />
        </a-form-item>
        <a-alert
          v-if="utilityForm.tenantId"
          type="info"
          show-icon
          :message="`${utilityForm.storeName} · ${utilityForm.roomNo}；上次抄表 ${utilityForm.meterDate || '未记录'}。本次只收水电费，不修改房租到期日。`"
          style="margin-bottom: 16px"
        />
        <a-form-item label="收款日期" required>
          <a-date-picker v-model:value="utilityForm.paidAt" value-format="YYYY-MM-DD" style="width: 100%" />
        </a-form-item>

        <div class="fee-block">
          <a-form-item label="水费计费方式">
            <a-radio-group v-model:value="utilityForm.waterMode" button-style="solid">
              <a-radio-button value="meter">按抄表</a-radio-button>
              <a-radio-button value="flat">包月</a-radio-button>
              <a-radio-button value="">不计水费</a-radio-button>
            </a-radio-group>
          </a-form-item>
          <template v-if="utilityForm.waterMode === 'meter'">
            <a-row :gutter="16">
              <a-col :span="8">
                <a-form-item label="上次读数"><a-input-number :value="utilityForm.lastWater" disabled style="width: 100%" /></a-form-item>
              </a-col>
              <a-col :span="8">
                <a-form-item label="本次读数" required>
                  <a-input-number v-model:value="utilityForm.waterReading" :min="0" :precision="1" style="width: 100%" />
                </a-form-item>
              </a-col>
              <a-col :span="8">
                <a-form-item label="单价（元）">
                  <a-input-number v-model:value="utilityForm.waterPrice" :min="0" :precision="2" style="width: 100%" />
                </a-form-item>
              </a-col>
            </a-row>
            <div class="fee-line">用水 {{ waterUsage }} × ¥{{ money(utilityForm.waterPrice) }} = <b>¥{{ money(waterFee) }}</b></div>
          </template>
          <a-form-item v-else-if="utilityForm.waterMode === 'flat'" label="水费（元）">
            <a-input-number v-model:value="utilityForm.waterFee" :min="0" :precision="2" style="width: 100%" />
          </a-form-item>
        </div>

        <div class="fee-block">
          <a-form-item label="电费计费方式">
            <a-radio-group v-model:value="utilityForm.electricityMode" button-style="solid">
              <a-radio-button value="meter">按抄表</a-radio-button>
              <a-radio-button value="flat">包月</a-radio-button>
              <a-radio-button value="">不计电费</a-radio-button>
            </a-radio-group>
          </a-form-item>
          <template v-if="utilityForm.electricityMode === 'meter'">
            <a-row :gutter="16">
              <a-col :span="8">
                <a-form-item label="上次读数"><a-input-number :value="utilityForm.lastElectricity" disabled style="width: 100%" /></a-form-item>
              </a-col>
              <a-col :span="8">
                <a-form-item label="本次读数" required>
                  <a-input-number v-model:value="utilityForm.electricityReading" :min="0" :precision="1" style="width: 100%" />
                </a-form-item>
              </a-col>
              <a-col :span="8">
                <a-form-item label="单价（元）">
                  <a-input-number v-model:value="utilityForm.electricityPrice" :min="0" :precision="2" style="width: 100%" />
                </a-form-item>
              </a-col>
            </a-row>
            <div class="fee-line">用电 {{ electricityUsage }} × ¥{{ money(utilityForm.electricityPrice) }} = <b>¥{{ money(electricityFee) }}</b></div>
          </template>
          <a-form-item v-else-if="utilityForm.electricityMode === 'flat'" label="电费（元）">
            <a-input-number v-model:value="utilityForm.electricityFee" :min="0" :precision="2" style="width: 100%" />
          </a-form-item>
        </div>

        <a-form-item label="备注">
          <a-textarea v-model:value="utilityForm.remark" :rows="2" :maxlength="100" show-count placeholder="如：水电费（微信转账）" />
        </a-form-item>
        <div class="total-line">
          <span>本次水电费合计</span>
          <b>¥{{ money(utilityTotal) }}</b>
          <span class="total-sub">房租 ¥0.00 · 房租到期日不变</span>
        </div>
      </a-form>
    </a-modal>

    <!-- 收款记录详情：删除入口收进详情，避免列表误触；删除前给出后果提醒 + 二次确认 -->
    <a-modal v-model:open="detailOpen" title="收款记录详情" :footer="null" :width="640">
      <template v-if="current">
        <div class="kv">
          <div class="kv-item" v-for="row in detailRows" :key="row.label">
            <span class="kv-k">{{ row.label }}</span>
            <span class="kv-v">{{ row.value }}</span>
          </div>
        </div>

        <a-alert
          type="warning"
          show-icon
          class="detail-alert"
          message="删除收款记录需谨慎"
          description="删除后该笔收款将从账单中消失、合计金额随之变化，且不可撤销。若本笔为抄表计费，房间水电表读数不会回退，下次计费基数可能偏小；删除操作会记入操作日志，可追溯。"
        />

        <div class="detail-footer">
          <a-button @click="detailOpen = false">关闭</a-button>
          <a-popconfirm
            title="再次确认：删除后不可撤销"
            ok-text="确认删除"
            cancel-text="取消"
            @confirm="removeCurrent"
          >
            <a-button danger :loading="removing">删除该记录</a-button>
          </a-popconfirm>
        </div>
      </template>
    </a-modal>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { message } from 'ant-design-vue'
import { paymentApi, roomApi, storeApi, tenantApi } from '@/api'
import { localDateStr } from '@/utils/date'

const list = ref([])
const stores = ref([])
const loading = ref(false)
const keyword = ref('')
const filterStore = ref(undefined)
// 未选月份时默认显示当前月
const defaultMonth = (() => {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`
})()
const filterMonth = ref(defaultMonth)
const tenants = ref([])
const utilityRooms = ref([])
const utilityOpen = ref(false)
const utilityLoading = ref(false)
const utilitySaving = ref(false)
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const isBlank = (v) => v === undefined || v === null || v === ''

function emptyUtilityForm() {
  return {
    tenantId: undefined,
    tenantName: '',
    storeId: undefined,
    storeName: '',
    roomId: undefined,
    roomNo: '',
    paidAt: localDateStr(),
    remark: '水电费',
    waterMode: 'meter',
    electricityMode: 'meter',
    lastWater: 0,
    lastElectricity: 0,
    meterDate: '',
    waterReading: 0,
    electricityReading: 0,
    waterPrice: 0,
    electricityPrice: 0,
    waterFee: 0,
    electricityFee: 0
  }
}
const utilityForm = reactive(emptyUtilityForm())

const tenantOptions = computed(() =>
  tenants.value
    .filter((t) => t.status === 'active' && t.roomId)
    .map((t) => ({
      value: t.id,
      label: `${t.name} · ${storeName(t.storeId)} · ${roomNo(t.roomId)}`
    }))
)
const waterUsage = computed(() =>
  utilityForm.waterMode === 'meter'
    ? Math.max(0, round2((Number(utilityForm.waterReading) || 0) - (Number(utilityForm.lastWater) || 0)))
    : 0
)
const electricityUsage = computed(() =>
  utilityForm.electricityMode === 'meter'
    ? Math.max(0, round2((Number(utilityForm.electricityReading) || 0) - (Number(utilityForm.lastElectricity) || 0)))
    : 0
)
const waterFee = computed(() => {
  if (utilityForm.waterMode === 'meter') return round2(waterUsage.value * (Number(utilityForm.waterPrice) || 0))
  if (utilityForm.waterMode === 'flat') return round2(Number(utilityForm.waterFee) || 0)
  return 0
})
const electricityFee = computed(() => {
  if (utilityForm.electricityMode === 'meter') return round2(electricityUsage.value * (Number(utilityForm.electricityPrice) || 0))
  if (utilityForm.electricityMode === 'flat') return round2(Number(utilityForm.electricityFee) || 0)
  return 0
})
const utilityTotal = computed(() => round2(waterFee.value + electricityFee.value))

function storeName(id) {
  return stores.value.find((s) => s.id === id)?.name || '—'
}
function roomNo(id) {
  return utilityRooms.value.find((r) => r.id === id)?.roomNo || '—'
}

async function openUtility() {
  utilityLoading.value = true
  try {
    const [s, t, r] = await Promise.all([
      storeApi.list(),
      tenantApi.list({ status: 'active' }),
      roomApi.list()
    ])
    stores.value = s.list || []
    tenants.value = t.list || []
    utilityRooms.value = r.list || []
    Object.assign(utilityForm, emptyUtilityForm())
    utilityOpen.value = true
  } catch (e) {
    message.error(e?.response?.data?.message || e.message || '加载水电费收款信息失败')
  } finally {
    utilityLoading.value = false
  }
}

function onUtilityTenantChange(tenantId) {
  const t = tenants.value.find((x) => x.id === tenantId)
  const room = utilityRooms.value.find((x) => x.id === t?.roomId)
  const store = stores.value.find((x) => x.id === t?.storeId)
  Object.assign(utilityForm, {
    tenantId,
    tenantName: t?.name || '',
    storeId: t?.storeId,
    storeName: store?.name || '',
    roomId: t?.roomId,
    roomNo: room?.roomNo || '',
    lastWater: room?.waterMeter ?? 0,
    lastElectricity: room?.electricityMeter ?? 0,
    meterDate: room?.meterDate || '',
    waterReading: room?.waterMeter ?? 0,
    electricityReading: room?.electricityMeter ?? 0,
    waterPrice: store?.waterPrice ?? 0,
    electricityPrice: store?.electricityPrice ?? 0
  })
}

async function submitUtility() {
  if (!utilityForm.tenantId) return message.warning('请选择在住租户')
  if (!utilityForm.paidAt) return message.warning('请选择收款日期')
  if (!utilityForm.waterMode && !utilityForm.electricityMode) return message.warning('请至少选择一项水电费计费方式')
  if (utilityForm.waterMode === 'meter') {
    const v = Number(utilityForm.waterReading)
    if (isBlank(utilityForm.waterReading) || !Number.isFinite(v)) return message.warning('请输入本次水表读数')
    if (v < (Number(utilityForm.lastWater) || 0)) return message.warning('本次水表读数不能小于上次读数')
  }
  if (utilityForm.electricityMode === 'meter') {
    const v = Number(utilityForm.electricityReading)
    if (isBlank(utilityForm.electricityReading) || !Number.isFinite(v)) return message.warning('请输入本次电表读数')
    if (v < (Number(utilityForm.lastElectricity) || 0)) return message.warning('本次电表读数不能小于上次读数')
  }
  if (utilityTotal.value <= 0) return message.warning('本次水电费合计须大于 0')

  utilitySaving.value = true
  try {
    await paymentApi.create({
      tenantId: utilityForm.tenantId,
      tenantName: utilityForm.tenantName,
      storeId: utilityForm.storeId,
      roomId: utilityForm.roomId,
      roomNo: utilityForm.roomNo,
      rentAmount: 0,
      paidAt: utilityForm.paidAt,
      remark: utilityForm.remark,
      waterMode: utilityForm.waterMode,
      electricityMode: utilityForm.electricityMode,
      waterReading: utilityForm.waterReading,
      electricityReading: utilityForm.electricityReading,
      waterPrice: utilityForm.waterPrice,
      electricityPrice: utilityForm.electricityPrice,
      waterFee: utilityForm.waterFee,
      electricityFee: utilityForm.electricityFee
    })
    message.success(`已收取「${utilityForm.tenantName}」水电费 ¥${money(utilityTotal.value)}`)
    utilityOpen.value = false
    await fetch()
  } catch (e) {
    message.error(e?.response?.data?.message || e.message || '水电费收款失败')
  } finally {
    utilitySaving.value = false
  }
}

const columns = [
  { title: '收款单号', dataIndex: 'no', key: 'no', width: 120 },
  { title: '租户', dataIndex: 'tenantName', key: 'tenantName', width: 90 },
  { title: '所属门店', dataIndex: 'storeName', key: 'storeName' },
  { title: '房间', dataIndex: 'roomNo', key: 'roomNo', width: 80 },
  { title: '费用类型', key: 'type', width: 100 },
  { title: '收取金额', key: 'amount', width: 110, align: 'right' },
  { title: '其中水电费', key: 'utility', width: 160 },
  { title: '房租到期日', key: 'period', width: 150 },
  { title: '收款日期', dataIndex: 'paidAt', key: 'paidAt', width: 160 },
  { title: '备注', dataIndex: 'remark', key: 'remark', ellipsis: true },
  { title: '操作', key: 'action', width: 90 }
]

// 千分位金额，与工作台收款弹窗口径一致
function money(n) {
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0)
}

const totalAmount = computed(() => list.value.reduce((sum, p) => sum + (p.amount || 0), 0))

// 是否包含水电费（水/电任一有费用或用量）
function hasUtility(p) {
  return (
    Number(p?.waterFee) > 0 ||
    Number(p?.electricityFee) > 0 ||
    Number(p?.waterUsage) > 0 ||
    Number(p?.electricityUsage) > 0
  )
}
// 费用类型从账单金额结构推导，兼容历史数据：独立水电单的房租金额为 0
function paymentType(p) {
  const rent = Number(p?.rentAmount) > 0
  const utility = hasUtility(p)
  if (!rent && utility) return { text: '水电费', color: 'processing' }
  if (rent && utility) return { text: '房租+水电', color: 'warning' }
  if (rent) return { text: '房租', color: 'default' }
  return { text: '其他', color: 'default' }
}
// 计费方式标签：兼容旧数据（仅有统一的 utilityMode）
function modeText(mode) {
  if (mode === 'meter') return '抄表'
  if (mode === 'flat') return '包月'
  return ''
}

// 按月汇总小计：按门店拆分
const monthlyByStore = computed(() => {
  const map = new Map()
  for (const p of list.value) {
    const k = p.storeName || '未分配'
    const cur = map.get(k) || { store: k, count: 0, amount: 0 }
    cur.count += 1
    cur.amount += p.amount || 0
    map.set(k, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
})

async function fetch() {
  loading.value = true
  try {
    const res = await paymentApi.list({
      keyword: keyword.value,
      storeId: filterStore.value,
      month: filterMonth.value
    })
    list.value = res.list
  } finally {
    loading.value = false
  }
}

// ---------- 详情与删除 ----------
const detailOpen = ref(false)
const current = ref(null)
const removing = ref(false)

const detailRows = computed(() => {
  const p = current.value
  if (!p) return []
  const yuan = (n) => `¥${money(n)}`
  const rows = [
    ['收款单号', p.no || '—'],
    ['租户', p.tenantName || '—'],
    ['所属门店', p.storeName || '—'],
    ['房间', p.roomNo || '—'],
    ['收取金额', yuan(p.amount)],
    ['其中房租', yuan(p.rentAmount)],
    ['收款日期', p.paidAt || '—'],
    ['录入时间', p.createdAt || '—'],
    ['房租到期日', p.rentNewDue || '—'],
    [
      '房租起止区间',
      (p.rentOldDue || p.rentNewDue) ? `${p.rentOldDue || '—'} → ${p.rentNewDue || '—'}` : '—'
    ],
    ['备注', p.remark || '—']
  ]
  if (hasUtility(p)) {
    rows.push(
      ['水费', `${yuan(p.waterFee)} · ${modeText(p.waterMode || p.utilityMode) || '未标注'} · 用量 ${p.waterUsage ?? 0}`],
      ['电费', `${yuan(p.electricityFee)} · ${modeText(p.electricityMode || p.utilityMode) || '未标注'} · 用量 ${p.electricityUsage ?? 0}`],
      ['水表读数', String(p.waterReading ?? 0)],
      ['电表读数', String(p.electricityReading ?? 0)]
    )
  }
  return rows.map(([label, value]) => ({ label, value }))
})

function openDetail(record) {
  current.value = record
  detailOpen.value = true
}

async function removeCurrent() {
  if (!current.value) return
  removing.value = true
  try {
    await paymentApi.remove(current.value.id)
    message.success('已删除收款记录')
    detailOpen.value = false
    current.value = null
    fetch()
  } catch (e) {
    message.error(e?.response?.data?.message || e.message || '删除失败')
  } finally {
    removing.value = false
  }
}

onMounted(async () => {
  const s = await storeApi.list()
  stores.value = s.list
  fetch()
})
</script>

<style scoped>
/* 统计条：中性数字，金额不用红色表达 */
.stat-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  align-items: baseline;
  padding: 16px 0 8px;
}
.stat-strip > span { font-size: 14px; color: rgba(0, 0, 0, 0.65); }
.stat-strip b {
  font-size: 16px;
  font-weight: 600;
  color: rgba(0, 0, 0, 0.88);
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}
.stat-amount { font-size: 24px !important; }
.subtotal-card { border: 1px solid #f0f0f0; border-radius: 8px; margin-bottom: 16px; }
.subtotal-title { font-size: 14px; color: rgba(0, 0, 0, 0.65); margin-bottom: 8px; }
.subtotal-list { display: flex; flex-wrap: wrap; gap: 4px 24px; }
.subtotal-item { font-size: 12px; color: rgba(0, 0, 0, 0.65); line-height: 1.5; }
.subtotal-item b { color: rgba(0, 0, 0, 0.88); font-variant-numeric: tabular-nums; }

.amount-cell {
  font-weight: 600;
  color: rgba(0, 0, 0, 0.88);
  font-variant-numeric: tabular-nums;
}
.utility-line { font-size: 12px; line-height: 1.5; color: rgba(0, 0, 0, 0.65); }
.cell-empty { color: rgba(0, 0, 0, 0.45); }
.u-mode {
  display: inline-block;
  font-size: 12px;
  color: #0958d9;
  background: #e6f4ff;
  border-radius: 2px;
  padding: 0 4px;
  margin-left: 4px;
}
.due-new {
  font-weight: 600;
  color: rgba(0, 0, 0, 0.88);
}
.due-range {
  font-size: 12px;
  color: rgba(0, 0, 0, 0.45);
  margin-top: 4px;
  line-height: 1.5;
}
.status-tag { margin: 0; border-radius: 2px; }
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
.total-line {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 16px;
  margin-top: 8px;
  border-top: 1px solid #f0f0f0;
  color: rgba(0, 0, 0, 0.65);
}
.total-line b {
  color: rgba(0, 0, 0, 0.88);
  font-size: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.total-sub { font-size: 12px; color: rgba(0, 0, 0, 0.45); }
.detail-alert { margin-top: 16px; }
.kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
}
.kv-item {
  display: flex;
  gap: 8px;
  font-size: 13px;
  line-height: 1.6;
  min-width: 0;
}
.kv-k {
  flex: 0 0 88px;
  color: #8c8c8c;
}
.kv-v {
  flex: 1;
  min-width: 0;
  color: rgba(0, 0, 0, 0.88);
  word-break: break-all;
}
.detail-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
@media (max-width: 640px) {
  .kv {
    grid-template-columns: 1fr;
  }
}
</style>
