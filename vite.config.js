import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

// 开发时后端地址（Node/Express）默认 3000，生产由 nginx 反代 /api
// 移动端视图里显式按需引入 Vant 组件 + 各自 CSS；
// 移动视图是懒加载的，所以桌面端不会加载 Vant。
// VITE_LOCAL=1 时把数据层整体换成 src/local 下的离线适配器，业务组件零改动。
// 更具体的别名必须排在 '@' 之前，否则会被 '@' 先匹配。
const local = process.env.VITE_LOCAL === '1'
const src = (p) => fileURLToPath(new URL(p, import.meta.url))
const alias = local
  ? [
      { find: /^@\/api\/request$/, replacement: src('./src/local/api/request.js') },
      { find: /^@\/api\/auth$/, replacement: src('./src/local/api/auth.js') },
      { find: /^@\/api$/, replacement: src('./src/local/api/index.js') },
      { find: /^@\/utils\/authImage$/, replacement: src('./src/local/authImage.js') },
      { find: /^@\/local-boot$/, replacement: src('./src/local/boot.js') },
      { find: '@', replacement: src('./src') }
    ]
  : [
      // Web 版把启动钩子和本地数据层整体指向空实现，确保 Rollup 不会扫描到 Capacitor 依赖
      { find: /^@\/local-boot$/, replacement: src('./src/local-boot.js') },
      { find: '@', replacement: src('./src') }
    ]

export default defineConfig({
  plugins: [vue()],
  resolve: { alias },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  }
})
