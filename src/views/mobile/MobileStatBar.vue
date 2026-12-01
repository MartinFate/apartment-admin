<template>
  <!-- 移动端统计条：口径与桌面 StatCards 一致，均随当前筛选条件联动。
       v1.7 起数值统一为中性深色，颜色只承载语义，不再默认染蓝。 -->
  <div class="stat-row" :style="{ gridTemplateColumns: `repeat(${items.length || 1}, minmax(0, 1fr))` }">
    <div class="stat" v-for="it in items" :key="it.label">
      <b :class="{ 'stat-danger': it.tone === 'danger', 'stat-warning': it.tone === 'warning' }">{{ it.value ?? 0 }}</b>
      <span>{{ it.label }}</span>
    </div>
  </div>
</template>

<script setup>
defineProps({
  items: { type: Array, default: () => [] }
})
</script>

<style scoped>
.stat-row {
  display: grid;
  gap: 8px;
  margin: 12px 0 4px;
}
.stat {
  background: #fafafa;
  border-radius: 8px;
  padding: 10px 4px;
  text-align: center;
}
.stat b {
  display: block;
  font-size: 18px;
  font-weight: 500;
  line-height: 1.4;
  color: rgba(0, 0, 0, 0.88);
  font-variant-numeric: tabular-nums;
}
.stat b.stat-danger { color: #cf1322; }
.stat b.stat-warning { color: #d48806; }
.stat span {
  font-size: 12px;
  color: rgba(0, 0, 0, 0.65);
}
</style>
