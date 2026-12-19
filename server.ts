import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Shared Gemini client for structured text intent parsing (gemini-helium)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Gemini client for audio transcription (gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const VOICE_PARSE_SCHEMA = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: ['alarm', 'schedule', 'note', 'multi'],
      description: 'Primary classification of the utterance.',
    },
    transcript: {
      type: 'string',
      description: 'Cleaned Chinese or mixed text transcript of what the user said.',
    },
    reply: {
      type: 'string',
      description: 'Concise, friendly Chinese confirmation summarizing what was scheduled or noted.',
    },
    alarms: {
      type: 'array',
      description: 'Alarms to create when the user mentions a near-term reminder, meeting today/tomorrow, or wake-up/clock alert.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short descriptive alarm title (e.g. 下午会议)' },
          targetDate: { type: 'string', description: 'Exact date in YYYY-MM-DD format' },
          targetTime: { type: 'string', description: 'Exact 24-hour time in HH:mm format (e.g. 14:00)' },
          leadMinutes: { type: 'number', description: 'Advance reminder lead time in minutes (0-180)' },
        },
        required: ['title', 'targetDate', 'targetTime', 'leadMinutes'],
      },
    },
    schedules: {
      type: 'array',
      description: 'Calendar schedule events when the user mentions future dates, appointments, meetings, or recurring plans (e.g. 下周三上午6点有约定).',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise event title' },
          date: { type: 'string', description: 'Exact date in YYYY-MM-DD format' },
          startTime: { type: 'string', description: 'Start time in 24-hour HH:mm format' },
          endTime: { type: 'string', description: 'End time in 24-hour HH:mm format (default 1 hour after start)' },
          category: { type: 'string', enum: ['meeting', 'appointment', 'personal', 'focus'] },
          location: { type: 'string', description: 'Location if mentioned, otherwise empty string' },
          reminderMinutes: { type: 'number', description: 'Advance reminder minutes (0-180)' },
          notes: { type: 'string', description: 'Additional details if mentioned, otherwise empty string' },
        },
        required: ['title', 'date', 'startTime', 'endTime', 'category', 'location', 'reminderMinutes', 'notes'],
      },
    },
    notes: {
      type: 'array',
      description: 'Notes created from casual speech, memos, thoughts, shopping lists, or tasks without a strict alarm/schedule trigger.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short summary title (max 24 chars)' },
          content: { type: 'string', description: 'Full refined memo content' },
          mode: {
            type: 'string',
            enum: ['sticky', 'entry'],
            description: 'Use sticky for quick reminders/desktop notes, entry for multi-item lists or structured logs.',
          },
          checklist: {
            type: 'array',
            items: { type: 'string' },
            description: 'Actionable sub-items extracted from speech if multiple items are mentioned, else empty array.',
          },
          colorTone: {
            type: 'string',
            enum: ['sun', 'mint', 'sky', 'rose', 'sand'],
          },
        },
        required: ['title', 'content', 'mode', 'checklist', 'colorTone'],
      },
    },
  },
  required: ['intent', 'transcript', 'reply', 'alarms', 'schedules', 'notes'],
};

const WEEKDAY_CN = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function buildSystemInstruction(clientLocalDate: string, clientLocalTime: string, clientWeekday: number, defaultLeadMinutes: number): string {
  const weekdayLabel = WEEKDAY_CN[clientWeekday] ?? '星期一';
  return `你是“灵动纪”智能语音规划助手。用户通过桌面悬浮灵动球发出语音或文字指令，你需要精确理解中文日常表达并规划为结构化数据。

当前用户本地时间上下文：
- 今天日期：${clientLocalDate}（${weekdayLabel}）
- 当前时间：${clientLocalTime}
- 用户默认闹钟提前量：${defaultLeadMinutes} 分钟

核心分类与时间推算规则：
1. **闹钟（alarms）**：
   - 当用户说“下午两点有个会议”、“提醒我八点半吃药”、“明天早上七点叫我起床”、“三点开会”等明确时间点提醒时，生成一个闹钟。
   - 如果用户提到具体的提前量（如“提前半小时提醒”），使用用户指定的 leadMinutes；否则使用用户默认提前量 ${defaultLeadMinutes} 分钟。
   - 如果用户说“下午两点有个会议”且同时具有会议属性，可同时创建一条闹钟（alarms）和一条日程（schedules），此时 intent 设为 "multi"；若只是单纯定闹钟/短时提醒则 intent 为 "alarm"。
   - 注意24小时制换算：上午6点 -> 06:00，下午2点 -> 14:00，晚上8点半 -> 20:30。如果用户说的今天的时间已经过去，且未强调“今天”，可顺延或按合理就近时间处理；若明确说“下午两点”，按当天或下一个合理日期计算。
2. **日程表（schedules）**：
   - 当用户说“下周三上午6点有约定”、“周五下午三点见客户”、“后天上午10点项目评审”等未来日期或日程安排时，精确计算目标日期 YYYY-MM-DD（以今天 ${clientLocalDate} ${weekdayLabel} 为基准：下周一到下周日指下一个自然周的对应星期几）。
   - 如果未说明结束时间，endTime 默认为 startTime 顺延 1 小时（如 06:00 -> 07:00，若跨午夜则设为 23:59）。
   - category 选择规则：会议/评审用 "meeting"，约定/见面/聚餐用 "appointment"，运动/买菜/生活用 "personal"，学习/写作/专注用 "focus"。
3. **日常会话与便签（notes）**：
   - 当用户进行日常会话、灵感记录、购物清单、待办备忘、随口嘱咐（没有明确要求设闹钟或排日程）时，识别整理为一条便签（notes）。
   - 如果内容包含多个事项（如“买牛奶、拿快递、给妈妈回电话”），提取到 checklist 数组并将 mode 设为 "entry"（或若用户明确说“贴个便签/放桌面”则设为 "sticky"）；若是简短灵感或提醒，mode 默认设为 "sticky"。
   - colorTone 根据语义柔和匹配：sun（重要提醒）、mint（生活购物）、sky（工作灵感）、rose（人情重要）、sand（日常随笔）。
4. **严格输出**：
   - 必须返回合法 JSON，包含 intent, transcript, reply, alarms, schedules, notes 全部字段，未用到的数组返回 []。
   - reply 用简短温暖的一句中文确认结果（如“已为您设置今日 14:00「下午会议」闹钟（提前 15 分钟响铃），并同步至日程表。”）。`;
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Voice audio transcription + natural language intent planning
  app.post('/api/voice/parse', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY 未配置，请在 Settings > Secrets 中检查 API Key。',
        });
        return;
      }

      const {
        audioBase64,
        mimeType,
        text,
        clientLocalDate,
        clientLocalTime,
        clientWeekday,
        defaultLeadMinutes,
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        text?: string;
        clientLocalDate?: string;
        clientLocalTime?: string;
        clientWeekday?: number;
        defaultLeadMinutes?: number;
      };

      const safeDate = typeof clientLocalDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(clientLocalDate)
        ? clientLocalDate
        : new Date().toISOString().slice(0, 10);
      const safeTime = typeof clientLocalTime === 'string' && /^\d{2}:\d{2}$/.test(clientLocalTime)
        ? clientLocalTime
        : new Date().toTimeString().slice(0, 5);
      const safeWeekday = typeof clientWeekday === 'number' && clientWeekday >= 0 && clientWeekday <= 6
        ? clientWeekday
        : new Date().getDay();
      const safeLead = typeof defaultLeadMinutes === 'number' && defaultLeadMinutes >= 0 && defaultLeadMinutes <= 180
        ? Math.round(defaultLeadMinutes)
        : 15;

      let resolvedText = typeof text === 'string' ? text.trim() : '';

      // Step 1: If audio was recorded, transcribe with gemini-3.5-transcribe
      if (audioBase64 && typeof audioBase64 === 'string' && audioBase64.length > 20) {
        const cleanMime = typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';

        const transcribeInteraction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: audioBase64,
              mime_type: cleanMime,
            },
            {
              type: 'text',
              text: '请将这段语音准确转写为中文（或中英混合）纯文字，保留所有时间、日期与事件内容，只输出转写文本本身。',
            },
          ],
          store: false,
        });

        const transcribed = (transcribeInteraction.output_text ?? '').trim();
        if (transcribed) {
          resolvedText = transcribed;
        }
      }

      if (!resolvedText) {
        res.status(400).json({
          error: '未识别到有效语音或文字内容，请靠近麦克风重试，或直接输入语音指令。',
        });
        return;
      }

      // Step 2: Parse structured intents with gemini-helium
      const parseInteraction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `用户输入内容：${resolvedText}`,
        system_instruction: buildSystemInstruction(safeDate, safeTime, safeWeekday, safeLead),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: VOICE_PARSE_SCHEMA,
        },
        store: false,
      });

      const rawJson = (parseInteraction.output_text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({ error: '语音理解返回为空，请重试。' });
        return;
      }

      const parsed = JSON.parse(rawJson);
      res.json({
        ...parsed,
        transcript: parsed.transcript || resolvedText,
      });
    } catch (err: unknown) {
      console.error('[/api/voice/parse] Error:', err);
      const message = err instanceof Error ? err.message : '语音解析服务暂时不可用';
      const status =
        message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
          ? 403
          : message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 500;
      res.status(status).json({ error: message });
    }
  });

  // Frontend serving (Vite dev middleware in dev, static dist in prod)
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OrbNote server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
