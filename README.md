# 大方無虞 VoiceItTodo

[![Security & Quality Checks](https://github.com/alvin999/voice-it-todo/actions/workflows/security.yml/badge.svg)](https://github.com/alvin999/voice-it-todo/actions/workflows/security.yml)
[![CodeQL](https://github.com/alvin999/voice-it-todo/actions/workflows/codeql.yml/badge.svg)](https://github.com/alvin999/voice-it-todo/actions/workflows/codeql.yml)
[![Dependabot](https://img.shields.io/badge/Dependabot-enabled-brightgreen.svg?logo=dependabot)](https://github.com/alvin999/voice-it-todo/security/dependabot)
[![Security Policy](https://img.shields.io/badge/Security-Policy-blue.svg?logo=shield)](./SECURITY.md)

> 「大方吾語，大方無虞」

現代化、語音優先（Voice-First）的極簡待辦便利貼應用，採用 **Local-first + BYOK AI + Cloudflare Pages Functions** 架構設計，無需綁定信用卡即可免費部署上線。

![大方無虞 VoiceItTodo 畫面預覽](./screenshots/screenshot.png)

## 💡 命名緣由

典出《老子》第四十一章：**「大方無隅，大器晚成，大音希聲，大象無形。」**

- **大方無虞**：
  1. **萬事無憂**：「無虞」意指毫無後顧之憂。待辦工具的終極價值，正是讓人在紛雜事務中放下焦慮，隨口交代、萬事妥貼、行事無虞。
- **大方吾語**：
  1. **吾語**：開口直言「吾之言語」，語音優先（Voice-First），擺脫繁瑣欄位打字的束縛。
  2. **大方吾語，大方無虞**：只要大方開口說出來，剩下的標題提煉、脈絡備註與標籤整理交由 AI 處理，自然成就心靈的平靜與無虞。
- **VoiceItTodo**：從便利貼 *PostIt* 轉化為用語音記錄的 *VoiceIt*，開口就能記下待辦。

## ✨ 核心設計理念

一般待辦工具分類過於繁瑣，而又限制只記一行字，過幾天回來往往忘記「當初為什麼要記這件事」。

**大方無虞 VoiceItTodo** 的解法：
- **語音快速捕捉**：內建 Web Speech API（`zh-TW`）即時語音輸入，打開即可口述。
- **自動拆解脈絡（一般整理 / 智慧解析）**：支援自備 AI 金鑰（BYOK：Gemini / Groq / OpenAI / Claude / OpenRouter / 本機 Ollama）進行語意拆解，未設定金鑰時自動降級為本機整理，將口語拆成**精簡標題**、**脈絡備註**、**時間／情境標籤**，並保留**原始逐字稿**（漸進式展開查看，主畫面維持清爽）。
- **Local-first 免登入即用**：預設將資料儲存在瀏覽器本機，零延遲、離線可用。
- **Google OAuth 雲端同步**：可選配連接 **Cloudflare Pages Functions + D1**，登入 Google 帳號即可安全地進行跨裝置雲端同步。

## 🛠️ 技術架構

### 前端（`src/`）
- React 19 + TypeScript + Vite
- `@dnd-kit`（流暢拖曳排序）
- `lucide-react`（現代化圖示）
- Web Speech API（免後端成本的即時語音輸入）
- BYOK AI 解析（支援本機 Ollama 或各大雲端 LLM API，金鑰於本機以 Web Crypto AES-GCM / PBKDF2 保護）

### 後端（`functions/api/[[route]].ts`）
- **Cloudflare Pages Functions** + **Hono**（與前端同源部署，支援 PKCE OAuth 2.0、HttpOnly JWT Session 與伺服器端撤銷機制）
- **Cloudflare D1**（Serverless SQLite，免費版 500 MB / 單庫、5 GB 總空間，免綁信用卡）

## 🚀 本地開發

### 1. 啟動前端（純 Local-first 模式即可運作）
```bash
npm install
npm run dev
```

### 2. 本地啟動完整 Pages Functions + D1（選配，需雲端登入與同步時使用）
```bash
npm run build
npx wrangler d1 execute voice-it-todo-db --local --file=./schema.sql
npx wrangler pages dev dist
```

## ☁️ 部署到 Cloudflare（完全免費、免綁信用卡）

### 1. 建立並初始化 Cloudflare D1 資料庫
```bash
npx wrangler login
npx wrangler d1 create voice-it-todo-db
# 將終端機顯示的 database_id 填入根目錄 wrangler.toml
npx wrangler d1 execute voice-it-todo-db --remote --file=./schema.sql
```

### 2. 部署 Cloudflare Pages（前後端同源一體部署）
1. 前往 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages**，連接此 GitHub Repo。
2. 建置設定：
   - **Root directory**：留空（專案根目錄）
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. 綁定 D1 與設定環境變數（**Settings** → **Bindings / Environment variables**）：
   - **D1 Database Binding**：變數名稱設為 `DB`，指向 `voice-it-todo-db`
   - `GOOGLE_CLIENT_ID`：Google Cloud Console 建立的 OAuth 2.0 Client ID（授權重新導向 URI 設為 `https://<你的網域>/api/auth/callback`）
   - `GOOGLE_CLIENT_SECRET`：對應的 OAuth 2.0 Client Secret
   - `JWT_SECRET`：高熵隨機字串（**至少 32 bytes**，例如執行 `openssl rand -base64 32` 產生）
   - `APP_ORIGIN`（建議設定）：正式站網域，例如 `https://your-app.pages.dev`
