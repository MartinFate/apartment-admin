<template>
  <div class="stat-bar">
    <div v-for="it in items" :key="it.label" class="stat-cell">
      <span class="stat-label">{{ it.label }}</span>
      <span class="stat-value">{{ it.value }}<small v-if="it.suffix" class="stat-suffix">{{ it.suffix }}</small></span>
    </div>
  </div>
</template>

<script setup>
// 桌面端统计条：与移动端各页的统计口径保持一致（均随当前筛选条件变化）。
// v1.7 起统一为中性深色数字，颜色只承载语义，不再给每个指标单独染色。
defineProps({
  items: { type: Array, default: () => [] }
})
</script>

<style scoped>
.stat-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 32px;
  align-items: baseline;
  padding: 16px 0 24px;
  border-bottom: 1px solid #f0f0f0;
  margin-bottom: 16px;
}
.stat-cell {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.stat-label {
  font-size: 14px;
  line-height: 1.5;
  color: rgba(0, 0, 0, 0.65);
}
.stat-value {
  font-size: 24px;
  font-weight: 600;
  line-height: 1.4;
  color: rgba(0, 0, 0, 0.88);
  font-variant-numeric: tabular-nums;
}
.stat-suffix {
  font-size: 12px;
  font-weight: 400;
  color: rgba(0, 0, 0, 0.45);
  margin-left: 4px;
}
</style>
