<template>
  <div>
    <van-search v-model="keyword" placeholder="搜索单号 / 租户 / 房号" @search="fetch" />

    <van-cell-group inset>
      <van-field
        :model-value="filterMonth || '全部月份'"
        label="查看月份"
        readonly
        is-link
        clickable
        @click="monthShow = true"
      />
      <MobileSelectField
        v-model="filterStore"
        label="按门店"
        placeholder="全部"
        :options="storeFilterOptions"
        @change="fetch"
      />
      <div v-if="filterMonth" class="clear-row">
        <van-button size="small" plain @click="clearMonth">清除月份（看全部）</van-button>
      </div>
    </van-cell-group>

    <div style="margin: 12px 16px">
      <van-button type="primary" block round :loading="utilityLoading" @click="openUtility">
        水电费收缴
      </van-button>
    </div>

    <div class="sum">
      <div class="sum-main">
        <div class="sum-label">合计金额（{{ list.length }} 笔）</div>
        <div class="sum-val">¥{{ money(totalAmount) }}</div>
      </div>
      <div class="sum-side">
        <div class="sum-label">按门店小计</div>
        <div v-if="byStore.length">
          <div class="sum-line" v-for="s in byStore" :key="s.store">
            {{ s.store }}：¥{{ money(s.amount) }}（{{ s.count }} 笔）
          </div>
        </div>
        <div v-else class="sum-line sum-dim">—</div>
      </div>
    </div>

    <van-empty v-if="!list.length" description="暂无收款记录，可点击上方「水电费收缴」" />

    <div v-else class="list">
      <div class="card" v-for="p in list" :key="p.id">
        <div class="c-head">
          <span class="c-no">{{ p.no }}</span>
          <span class="c-amt">¥{{ money(p.amount) }}</span>
        </div>
        <div class="c-sub c-dim">费用类型：{{ paymentType(p).text }}</div>
        <div class="c-sub">
          {{ p.tenantName || '—' }} · {{ p.storeName || '—' }} {{ p.roomNo || '' }}
        </div>
        <div class="c-sub c-dim">
          房租到期日：{{ p.rentNewDue || '—' }}
        </div>
        <div class="c-sub c-dim" v-if="p.rentOldDue || p.rentNewDue">
          起止区间：{{ p.rentOldDue || '—' }} → {{ p.rentNewDue || '—' }}
        </div>
        <div class="c-sub c-dim">
          收款日期 {{ p.paidAt || '—' }}
          <span v-if="p.remark"> · {{ p.remark }}</span>
        </div>
        <div v-if="hasUtility(p)" class="c-util">
          <div>
            <span class="u-tag">{{ modeText(p.waterMode || p.utilityMode) }}</span>
            水 ¥{{ money(p.waterFee) }}（{{ p.waterUsage }}）
          </div>
          <div>
            <span class="u-tag">{{ modeText(p.electricityMode || p.utilityMode) }}</span>
            电 ¥{{ money(p.electricityFee) }}（{{ p.electricityUsage }}）
          </div>
        </div>
        <div class="c-actions">
          <van-button size="small" plain @click="openDetail(p)">查看详情</van-button>
        </div>
      </div>
    </div>

    <!-- 独立水电费收缴：只生成水电账单，不顺延房租到期日 -->
    <van-popup
      v-model:show="utilityShow"
      position="bottom"
      round
      closeable
      :style="{ height: '88%' }"
    >
      <div class="utility-page">
        <div class="utility-title">水电费收缴</div>
        <div class="utility-scroll">
          <MobileSelectField
            v-model="utilityForm.tenantId"
            label="在住租户"
            required
            :options="tenantOptions"
            @change="onUtilityTenantChange"
          />
          <div v-if="utilityForm.tenantId" class="tip">
            {{ utilityForm.storeName }} · {{ utilityForm.roomNo }}；上次抄表 {{ utilityForm.meterDate || '未记录' }}：水 {{ utilityForm.lastWater }}、电 {{ utilityForm.lastElectricity }}。本次不改变房租到期日。
          </div>
          <MobileDateField v-model="utilityForm.paidAt" label="收款日期" required />

          <div class="grp">水费</div>
          <van-radio-group v-model="utilityForm.waterMode" direction="horizontal" class="mode-row">
            <van-radio name="meter">按抄表</van-radio>
            <van-radio name="flat">包月</van-radio>
            <van-radio name="">不计</van-radio>
          </van-radio-group>
          <template v-if="utilityForm.waterMode === 'meter'">
            <van-cell-group inset>
              <van-field :model-value="String(utilityForm.lastWater)" label="上次读数" readonly />
              <van-field v-model="utilityForm.waterReading" type="number" label="本次读数" placeholder="读数" />
              <van-field v-model="utilityForm.waterPrice" type="number" label="水单价(元)" />
            </van-cell-group>
            <div class="tip">用水 {{ waterUsage }} × ¥{{ utilityForm.waterPrice }} = <b>¥{{ money(waterFee) }}</b></div>
          </template>
          <template v-else-if="utilityForm.waterMode === 'flat'">
            <van-cell-group inset>
              <van-field v-model="utilityForm.waterFee" type="number" label="水费(元)" placeholder="0" />
            </van-cell-group>
          </template>

          <div class="grp">电费</div>
          <van-radio-group v-model="utilityForm.electricityMode" direction="horizontal" class="mode-row">
            <van-radio name="meter">按抄表</van-radio>
            <van-radio name="flat">包月</van-radio>
            <van-radio name="">不计</van-radio>
          </van-radio-group>
          <template v-if="utilityForm.electricityMode === 'meter'">
            <van-cell-group inset>
              <van-field :model-value="String(utilityForm.lastElectricity)" label="上次读数" readonly />
              <van-field v-model="utilityForm.electricityReading" type="number" label="本次读数" placeholder="读数" />
              <van-field v-model="utilityForm.electricityPrice" type="number" label="电单价(元)" />
            </van-cell-group>
            <div class="tip">用电 {{ electricityUsage }} × ¥{{ utilityForm.electricityPrice }} = <b>¥{{ money(electricityFee) }}</b></div>
          </template>
          <template v-else-if="utilityForm.electricityMode === 'flat'">
            <van-cell-group inset>
              <van-field v-model="utilityForm.electricityFee" type="number" label="电费(元)" placeholder="0" />
            </van-cell-group>
          </template>

          <van-cell-group inset>
            <van-field
              v-model="utilityForm.remark"
              type="textarea"
              rows="2"
              autosize
              maxlength="100"
              show-word-limit
              label="备注"
              placeholder="如：水电费（微信转账）"
            />
          </van-cell-group>
          <div class="total">本次水电费合计：<b>¥{{ money(utilityTotal) }}</b></div>
        </div>
        <div class="utility-actions">
          <van-button type="primary" block round :loading="utilitySaving" @click="submitUtility">
            确认收款 ¥{{ money(utilityTotal) }}
          </van-button>
        </div>
      </div>
    </van-popup>

    <van-popup v-model:show="monthShow" position="bottom" round>
      <van-picker
        :columns="monthColumns"
        :model-value="monthValue"
        title="选择月份"
        @confirm="onMonthConfirm"
        @cancel="monthShow = false"
      />
    </van-popup>

    <!-- 收款详情：删除入口收进详情，展示完整信息与风险提醒后再二次确认 -->
    <van-popup
      v-model:show="detailShow"
      position="bottom"
      round
      closeable
      :style="{ height: '76%' }"
    >
      <div class="detail">
        <div class="detail-title">收款记录详情</div>
        <div class="detail-scroll" v-if="detail">
          <div class="kv">
            <div class="kv-row" v-for="row in detailRows" :key="row.label">
              <span class="kv-k">{{ row.label }}</span>
              <span class="kv-v">{{ row.value }}</span>
            </div>
          </div>
          <div class="warn">
            <div class="warn-t">删除收款记录需谨慎</div>
            <div class="warn-b">
              删除后该笔收款将从账单中消失、合计金额随之变化，且不可撤销。若本笔为抄表计费，房间水电表读数不会回退，下次计费基数可能偏小；删除操作会记入操作日志，可追溯。
            </div>
          </div>
        </div>
        <div class="detail-actions">
          <van-button block round plain @click="detailShow = false">关闭</van-button>
          <van-button block round type="danger" :loading="removing" @click="removeCurrent">
            删除该记录
          </van-button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
// 显式按需引入 Vant 组件 + 共用样式
import {
  Search as VanSearch,
  Button as VanButton,
  Empty as VanEmpty,
  Popup as VanPopup,
  Picker as VanPicker,
  CellGroup as VanCellGroup,
  Field as VanField,
  Radio as VanRadio,
  RadioGroup as VanRadioGroup,
  showConfirmDialog,
  showToast
} from 'vant'
import './vant.css'
import MobileSelectField from './MobileSelectField.vue'
import MobileDateField from './MobileDateField.vue'
import { paymentApi, roomApi, storeApi, tenantApi } from '@/api'
import { localDateStr } from '@/utils/date'

const list = ref([])
const stores = ref([])
const keyword = ref('')
const filterStore = ref('')
const monthShow = ref(false)

const now = new Date()
const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
const filterMonth = ref(thisMonth)
const utilityRooms = ref([])
const activeTenants = ref([])
const utilityShow = ref(false)
const utilityLoading = ref(false)
const utilitySaving = ref(false)
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const isBlank = (v) => v === undefined || v === null || v === ''

function emptyUtilityForm() {
  return {
    tenantId: '',
    tenantName: '',
    storeId: '',
    storeName: '',
    roomId: '',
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
  activeTenants.value
    .filter((t) => t.status === 'active' && t.roomId)
    .map((t) => ({
      text: `${t.name} · ${storeName(t.storeId)} · ${roomNo(t.roomId)}`,
      value: t.id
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
    activeTenants.value = t.list || []
    utilityRooms.value = r.list || []
    Object.assign(utilityForm, emptyUtilityForm())
    utilityShow.value = true
  } catch (e) {
    showToast(e?.response?.data?.message || e.message || '加载水电费收款信息失败')
  } finally {
    utilityLoading.value = false
  }
}

function onUtilityTenantChange(tenantId) {
  const t = activeTenants.value.find((x) => x.id === tenantId)
  const room = utilityRooms.value.find((x) => x.id === t?.roomId)
  const store = stores.value.find((x) => x.id === t?.storeId)
  Object.assign(utilityForm, {
    tenantId,
    tenantName: t?.name || '',
    storeId: t?.storeId || '',
    storeName: store?.name || '',
    roomId: t?.roomId || '',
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
  if (!utilityForm.tenantId) return showToast('请选择在住租户')
  if (!utilityForm.paidAt) return showToast('请选择收款日期')
  if (!utilityForm.waterMode && !utilityForm.electricityMode) return showToast('请至少选择一项水电费计费方式')
  if (utilityForm.waterMode === 'meter') {
    const v = Number(utilityForm.waterReading)
    if (isBlank(utilityForm.waterReading) || !Number.isFinite(v)) return showToast('请输入本次水表读数')
    if (v < (Number(utilityForm.lastWater) || 0)) return showToast('本次水表读数不能小于上次读数')
  }
  if (utilityForm.electricityMode === 'meter') {
    const v = Number(utilityForm.electricityReading)
    if (isBlank(utilityForm.electricityReading) || !Number.isFinite(v)) return showToast('请输入本次电表读数')
    if (v < (Number(utilityForm.lastElectricity) || 0)) return showToast('本次电表读数不能小于上次读数')
  }
  if (utilityTotal.value <= 0) return showToast('本次水电费合计须大于 0')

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
    showToast(`已收取「${utilityForm.tenantName}」水电费 ¥${money(utilityTotal.value)}`)
    utilityShow.value = false
    await fetch()
  } catch (e) {
    showToast(e?.response?.data?.message || e.message || '水电费收款失败')
  } finally {
    utilitySaving.value = false
  }
}

const years = []
for (let y = now.getFullYear() - 2; y <= now.getFullYear() + 1; y++) years.push(String(y))
const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

// Vant Picker 的多列写法是「数组的数组」：[[{text,value}...], [{text,value}...]]。
// 写成 [{values:[...]}] 会被当成单列，渲染出空白滚轮。
const monthColumns = [
  years.map((y) => ({ text: y + ' 年', value: y })),
  months.map((m) => ({ text: m + ' 月', value: m }))
]
// 默认滚到当前月
const monthValue = ref([String(now.getFullYear()), months[now.getMonth()]])

const storeFilterOptions = computed(() => [
  { text: '全部', value: '' },
  ...stores.value.map((s) => ({ text: s.name, value: s.id }))
])

// 千分位金额，与桌面收费账单 / 工作台收款弹窗口径一致
function money(n) {
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0)
}

const totalAmount = computed(() => list.value.reduce((s, p) => s + (p.amount || 0), 0))

function hasUtility(p) {
  return (
    Number(p?.waterFee) > 0 ||
    Number(p?.electricityFee) > 0 ||
    Number(p?.waterUsage) > 0 ||
    Number(p?.electricityUsage) > 0
  )
}
function paymentType(p) {
  const rent = Number(p?.rentAmount) > 0
  const utility = hasUtility(p)
  if (!rent && utility) return { text: '水电费' }
  if (rent && utility) return { text: '房租+水电' }
  if (rent) return { text: '房租' }
  return { text: '其他' }
}
function modeText(mode) {
  if (mode === 'meter') return '抄表'
  if (mode === 'flat') return '包月'
  return ''
}

const byStore = computed(() => {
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

function onMonthConfirm({ selectedValues }) {
  monthShow.value = false
  filterMonth.value = `${selectedValues[0]}-${selectedValues[1]}`
  monthValue.value = [selectedValues[0], selectedValues[1]]
  fetch()
}

function clearMonth() {
  filterMonth.value = ''
  fetch()
}

async function fetch() {
  const params = {}
  if (keyword.value.trim()) params.keyword = keyword.value.trim()
  if (filterStore.value !== '') params.storeId = filterStore.value
  if (filterMonth.value) params.month = filterMonth.value
  const res = await paymentApi.list(params)
  list.value = res.list || []
}

// ---------- 详情与删除 ----------
const detailShow = ref(false)
const detail = ref(null)
const removing = ref(false)

const detailRows = computed(() => {
  const p = detail.value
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
  detail.value = record
  detailShow.value = true
}

async function removeCurrent() {
  const p = detail.value
  if (!p) return
  try {
    await showConfirmDialog({
      title: '确认删除收款记录',
      message: `单号 ${p.no} · ${p.amount ?? 0} 元\n\n删除后不可撤销；抄表计费的水电表读数不会回退；该操作会记入操作日志。`,
      messageAlign: 'left',
      confirmButtonText: '确认删除',
      confirmButtonColor: '#ee0a24'
    })
  } catch {
    return
  }
  removing.value = true
  try {
    await paymentApi.remove(p.id)
    showToast('已删除')
    detailShow.value = false
    detail.value = null
    fetch()
  } catch (e) {
    showToast(e?.response?.data?.message || e.message || '删除失败')
  } finally {
    removing.value = false
  }
}

onMounted(async () => {
  const s = await storeApi.list()
  stores.value = s.list || []
  await fetch()
})
</script>

<style scoped>
.utility-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 20px 0 16px;
  box-sizing: border-box;
}
.utility-title {
  flex: none;
  font-size: 16px;
  font-weight: 500;
  text-align: center;
  margin-bottom: 12px;
}
.utility-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.utility-actions {
  flex: none;
  padding: 12px 16px 0;
  border-top: 1px solid #f0f0f0;
}
.grp {
  font-size: 13px;
  color: #8c8c8c;
  padding: 14px 16px 6px;
}
.tip {
  margin: 8px 16px;
  padding: 8px 10px;
  background: #fafafa;
  border-radius: 8px;
  color: #646566;
  font-size: 12px;
  line-height: 1.6;
}
.tip b { color: rgba(0, 0, 0, 0.88); }
.mode-row {
  padding: 0 16px 8px;
}
.mode-row :deep(.van-radio) { margin-right: 14px; }
.total {
  margin: 12px 16px;
  padding-top: 12px;
  border-top: 1px solid #f0f0f0;
  font-size: 15px;
}
.total b {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
  color: rgba(0, 0, 0, 0.88);
}
.sum {
  display: flex;
  gap: 10px;
  margin: 12px 0;
  padding: 12px;
  background: #fafafa;
  border-radius: 12px;
}
.sum-main {
  flex: 1;
  min-width: 0;
}
.sum-side {
  flex: 1;
  min-width: 0;
  border-left: 1px solid #f0f0f0;
  padding-left: 10px;
}
.sum-label {
  font-size: 11px;
  color: #8c8c8c;
  margin-bottom: 4px;
}
.sum-val {
  font-size: 20px;
  font-weight: 600;
  color: rgba(0, 0, 0, 0.88);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.sum-line {
  font-size: 12px;
  color: #555;
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sum-dim {
  color: #999;
}

.clear-row {
  padding: 8px 16px 10px;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.card {
  border: 1px solid #f0f0f0;
  border-radius: 12px;
  padding: 12px;
}
.c-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.c-no {
  font-size: 13px;
  color: #8c8c8c;
}
.c-amt {
  font-size: 17px;
  font-weight: 600;
  color: rgba(0, 0, 0, 0.88);
  font-variant-numeric: tabular-nums;
}
.c-sub {
  font-size: 13px;
  color: #555;
  margin-top: 4px;
}
.c-dim {
  color: #999;
}
.c-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 10px;
}
.c-util {
  margin-top: 6px;
  font-size: 12px;
  color: #6b6b6b;
  background: #fafafa;
  border-radius: 6px;
  padding: 6px 8px;
}
.u-tag {
  display: inline-block;
  font-size: 11px;
  color: #1668dc;
  background: #e8f2ff;
  border-radius: 4px;
  padding: 0 5px;
  margin-right: 6px;
}

.detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 20px 16px 16px;
  box-sizing: border-box;
}
.detail-title {
  font-size: 16px;
  font-weight: 500;
  text-align: center;
  margin-bottom: 14px;
}
.detail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.kv {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.kv-row {
  display: flex;
  gap: 10px;
  font-size: 13px;
  line-height: 1.5;
}
.kv-k {
  flex: 0 0 92px;
  color: #969799;
}
.kv-v {
  flex: 1;
  min-width: 0;
  color: #323233;
  word-break: break-all;
}
.warn {
  margin-top: 16px;
  padding: 10px 12px;
  background: #fffbe8;
  border: 1px solid #ffe58f;
  border-radius: 8px;
}
.warn-t {
  font-size: 13px;
  font-weight: 500;
  color: #ad6800;
  margin-bottom: 4px;
}
.warn-b {
  font-size: 12px;
  color: #874d00;
  line-height: 1.6;
}
.detail-actions {
  display: flex;
  gap: 8px;
  padding-top: 12px;
}
</style>
