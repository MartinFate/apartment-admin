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
        <template v-if="column.key === 'amount'">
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
        <span class="cell-empty">暂无收款记录。可在「工作台」当前在住里点击「房租收缴」生成。</span>
      </template>
    </a-table>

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
import { computed, onMounted, ref } from 'vue'
import { message } from 'ant-design-vue'
import { paymentApi, storeApi } from '@/api'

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

const columns = [
  { title: '收款单号', dataIndex: 'no', key: 'no', width: 120 },
  { title: '租户', dataIndex: 'tenantName', key: 'tenantName', width: 90 },
  { title: '所属门店', dataIndex: 'storeName', key: 'storeName' },
  { title: '房间', dataIndex: 'roomNo', key: 'roomNo', width: 80 },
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
