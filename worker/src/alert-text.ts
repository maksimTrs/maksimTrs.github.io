// Texts of the owner alerts: each one is a small runbook in Russian (the owner reads them on
// the phone): what happened, what visitors see, the likely cause, and the steps with commands
// to copy. Telegram HTML (parse_mode HTML): <pre> blocks get a copy button. Anything that
// comes from outside (an upstream error message) is escaped and cut short. Numbers only:
// never visitor text, hashes or tokens (PLAN section 6).

export const esc = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const d1 = (sql: string) =>
  `npx wrangler d1 execute ai-factory-chat --remote --command "${sql}"`;

export const COMMANDS = {
  chatOff: d1("UPDATE settings SET value='off' WHERE key='chat_enabled'"),
  chatOn: d1("UPDATE settings SET value='on' WHERE key='chat_enabled'"),
  budget: d1(
    "SELECT period, ROUND(spent_nusd / 1e9, 4) AS spent_usd FROM budget ORDER BY period DESC LIMIT 2",
  ),
  counters: d1("SELECT key, count FROM counters WHERE key LIKE 'stat:%'"),
  tailErrors: "npx wrangler tail --format pretty --status error",
  tail: "npx wrangler tail --format pretty",
  secretPut: (name: string) =>
    `read -rs V && printf '%s' "$V" | npx wrangler secret put ${name}; unset V`,
  setting: (key: string, value: string) =>
    d1(`UPDATE settings SET value='${value}' WHERE key='${key}'`),
};

/** What follows a command: how it behaves, what to expect. */
const AFTER = {
  d1: "Ожидаемо: в ответе «success»: true. Действует со следующего запроса, деплой не нужен.",
  tail: "Показывает только новые запросы, пока не нажмёшь Ctrl+C. Прошлые — дашборд: Workers &amp; Pages → ai-factory-chat → Logs.",
  secret:
    "Терминал ждёт ввода: вставь значение, Enter. Ввод не виден — так и задумано. Ожидаемо: «✨ Success! Uploaded secret». Действует сразу.",
};

const WHERE =
  "<i>Команды — в Git Bash, из папки <code>worker</code> репозитория. Вставка: правая кнопка → Paste или Shift+Insert (не Ctrl+V).</i>";

const LOGIN_HINT =
  "<blockquote expandable><i>Не сработало? «not authenticated» / «Authentication error» — истёк вход в Cloudflare: " +
  "<code>npx wrangler login</code> (откроет браузер → Allow), проверить: <code>npx wrangler whoami</code>. " +
  "«Could not find wrangler.jsonc» / «Couldn't find a D1 DB» — ты не в папке <code>worker</code>. " +
  "Все команды — docs/cloudflare-commands.md.</i></blockquote>";

export interface Step {
  /** HTML: what to do and why. */
  text: string;
  cmd?: string;
  /** HTML: how the command behaves, what to expect after it. */
  after?: string;
}

export interface AlertText {
  icon: "🔴" | "🟠" | "🟡" | "📊";
  title: string;
  /** HTML lines: what happened, what visitors see, numbers, the cause. */
  lines: string[];
  steps: Step[];
}

const killSwitch = (why: string): Step => ({
  text: `${why} — выключить чат (посетители увидят «temporarily unavailable», модель не вызывается):`,
  cmd: COMMANDS.chatOff,
  after: `${AFTER.d1} Включить обратно: <code>${esc(COMMANDS.chatOn)}</code>`,
});

const logs = (errorsOnly: boolean): Step => ({
  text: errorsOnly ? "Ошибки Worker'а вживую:" : "Запросы к Worker'у вживую:",
  cmd: errorsOnly ? COMMANDS.tailErrors : COMMANDS.tail,
  after: AFTER.tail,
});

/** Telegram refuses messages over 4096 characters; the texts stay well under it. */
export const TELEGRAM_LIMIT = 4096;

export function render(kind: string, now: number, text: AlertText): string {
  const time = new Date(now).toISOString().slice(0, 16).replace("T", " ");
  const steps = text.steps.map((step, i) =>
    [
      `${String(i + 1)}. ${step.text}`,
      step.cmd ? `<pre>${esc(step.cmd)}</pre>` : "",
      step.after ? `<i>${step.after}</i>` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  const usesWrangler = text.steps.some((s) => s.cmd?.includes("wrangler"));
  return [
    `${text.icon} <b>${esc(text.title)}</b>`,
    `<code>${kind}</code> · ${time} UTC`,
    "",
    ...text.lines,
    ...(steps.length ? ["", "<b>Что сделать:</b>", ...steps] : []),
    ...(usesWrangler ? ["", WHERE, LOGIN_HINT] : []),
  ].join("\n");
}

export const usd = (nusd: number) => `$${(nusd / 1e9).toFixed(3)}`;
const pct = (part: number, whole: number) =>
  `${String(Math.floor((part * 100) / whole))} %`;

export function budgetDay50(spent: number, cap: number, questions: number) {
  return {
    icon: "🟡",
    title: "Бюджет дня: 50 %",
    lines: [
      `<b>Что:</b> за сегодня (UTC) потрачено ${usd(spent)} из ${usd(cap)} (${pct(spent, cap)}), вопросов сохранено: ${String(questions)}.`,
      "<b>Посетители:</b> чат работает. На 100 % встанет на паузу до 00:00 UTC сам.",
      "<b>Норма?</b> Обычный день — центы. Если 50 % набралось за пару часов или вопросов мало, а денег много — похоже на злоупотребление.",
    ],
    steps: [
      logs(false),
      killSwitch("Похоже на атаку"),
      {
        text: "Потрачено по дням и за месяц:",
        cmd: COMMANDS.budget,
        after:
          "Ожидаемо: строки day:… и month:… с суммой в долларах (spent_usd).",
      },
    ],
  } satisfies AlertText;
}

export function budgetMonth(level: 50 | 80, spent: number, cap: number) {
  return {
    icon: level === 80 ? "🟠" : "🟡",
    title: `Бюджет месяца: ${String(level)} %`,
    lines: [
      `<b>Что:</b> с начала месяца потрачено ${usd(spent)} из ${usd(cap)} (${pct(spent, cap)}).`,
      "<b>Посетители:</b> чат работает. На 100 % встанет на паузу до 1-го числа сам.",
      level === 80
        ? "<b>Обрати внимание:</b> до конца месяца остаётся 20 %. Если месяц только начался — расход аномальный."
        : "<b>Норма?</b> Если половина месяца уже прошла — да.",
    ],
    steps: [
      {
        text: "Потрачено по дням и за месяц:",
        cmd: COMMANDS.budget,
      },
      killSwitch("Расход аномальный"),
    ],
  } satisfies AlertText;
}

export function budgetExhausted(until: "day" | "month") {
  return until === "day"
    ? ({
        icon: "🟠",
        title: "Дневной бюджет исчерпан",
        lines: [
          "<b>Что:</b> следующий вопрос не помещается в дневной лимит — чат на паузе.",
          "<b>Посетители:</b> видят «today’s limit… back tomorrow». Откроется сам в 00:00 UTC.",
          "<b>Делать ничего не нужно</b>, если день был просто активным. Kill switch не нужен — пауза уже действует.",
        ],
        steps: [
          logs(false),
          {
            text: "Только если лимит мал для нормального трафика — поднять (в долларах, с точкой):",
            cmd: COMMANDS.setting("budget_day_usd", "0.30"),
            after: `${AFTER.d1} Месячный лимит и лимиты Gateway / Console при этом не меняются.`,
          },
        ],
      } satisfies AlertText)
    : ({
        icon: "🔴",
        title: "Месячный бюджет исчерпан",
        lines: [
          "<b>Что:</b> месячный лимит D1 использован — чат на паузе до 1-го числа.",
          "<b>Посетители:</b> видят «this month’s limit… back next month».",
          "<b>Проверь,</b> не было ли атаки: месячный лимит обычно не кончается.",
        ],
        steps: [
          {
            text: "Расход по дням:",
            cmd: COMMANDS.budget,
          },
          logs(false),
        ],
      } satisfies AlertText);
}

export interface UpstreamFailure {
  status: number | "connection";
  /** Who answered: the AI Gateway itself, Anthropic behind it, or nobody. */
  source: "gateway" | "anthropic" | "network";
  /** The error as the upstream wrote it (no visitor text in it); cut and escaped here. */
  message: string;
  paused: boolean;
}

export function upstreamError(f: UpstreamFailure): AlertText {
  const detail = f.message
    ? [`<b>Ошибка:</b> <code>${esc(f.message.slice(0, 200))}</code>`]
    : [];
  const who =
    f.source === "gateway"
      ? "AI Gateway"
      : f.source === "anthropic"
        ? "Anthropic"
        : "сеть";
  const status = `${who}, ${f.status === "connection" ? "нет ответа" : `HTTP ${String(f.status)}`}`;
  const visitorsDown =
    "<b>Посетители:</b> видят «temporarily unavailable» на каждый вопрос.";
  const next =
    "<i>Следующий такой алерт — не раньше чем через час, даже если ошибка продолжается.</i>";

  if (f.paused) {
    return {
      icon: "🟠",
      title: "Сработал лимит расхода у провайдера",
      lines: [
        `<b>Что:</b> ${status} — лимит ${f.source === "gateway" ? "AI Gateway (Settings → Limits → Spend)" : "Claude Console (workspace chat)"} исчерпан.`,
        ...detail,
        "<b>Посетители:</b> видят «this month’s limit… back next month».",
        "<b>Странно, если</b> бюджет D1 далёк от исчерпания: лимит D1 должен срабатывать раньше. Сверь расход.",
        next,
      ],
      steps: [
        { text: "Расход по счётчику Worker'а:", cmd: COMMANDS.budget },
        {
          text:
            f.source === "gateway"
              ? "Дашборд Cloudflare → AI → AI Gateway → ai-factory-chat → Analytics (Cost) и Settings → Limits."
              : "Claude Console → Workspaces → chat → Spend limits.",
        },
      ],
    };
  }
  if (f.status === 401 || f.status === 403) {
    const gateway = f.source === "gateway";
    return {
      icon: "🔴",
      title: gateway
        ? "AI Gateway не принял токен"
        : "Anthropic не принял ключ",
      lines: [
        `<b>Что:</b> ${status}.`,
        ...detail,
        visitorsDown,
        gateway
          ? "<b>Вероятно:</b> токен <code>CF_AIG_TOKEN</code> удалён, истёк или потерял право «AI Gateway · Run»."
          : "<b>Вероятно:</b> ключ <code>ANTHROPIC_API_KEY</code> отключён (Disable), удалён, или workspace архивирован.",
        next,
      ],
      steps: [
        {
          text: gateway
            ? "Дашборд Cloudflare → AI → AI Gateway → ai-factory-chat: создать токен с правом «AI Gateway · Run», скопировать."
            : "Claude Console → Workspaces → chat → API keys: если ключ отключён — включить (Enable), и всё; если удалён — создать новый и скопировать.",
        },
        {
          text: "Записать новое значение в Worker:",
          cmd: COMMANDS.secretPut(
            gateway ? "CF_AIG_TOKEN" : "ANTHROPIC_API_KEY",
          ),
          after: AFTER.secret,
        },
        logs(true),
      ],
    };
  }
  if (f.status === "connection" || f.status >= 500) {
    return {
      icon: "🟠",
      title: "Провайдер модели недоступен",
      lines: [
        `<b>Что:</b> ${status}.`,
        ...detail,
        visitorsDown,
        "<b>Вероятно:</b> сбой у Anthropic или Cloudflare (529 = перегрузка Anthropic). Обычно проходит сам.",
        "<b>Делать:</b> ничего, если status.claude.com / cloudflarestatus.com показывают инцидент. Kill switch не нужен — денег не тратится.",
        next,
      ],
      steps: [logs(true)],
    };
  }
  if (f.status === 429) {
    return {
      icon: "🟡",
      title: "Anthropic ограничил частоту запросов",
      lines: [
        `<b>Что:</b> ${status} — rate limit Anthropic (не лимит денег).`,
        ...detail,
        "<b>Посетители:</b> часть вопросов получает «temporarily unavailable».",
        "<b>Вероятно:</b> всплеск трафика. Проверь, нет ли параллельно алертов spike_*.",
        next,
      ],
      steps: [
        logs(false),
        killSwitch("Если это атака"),
        { text: "Лимиты частоты: Claude Console → Limits." },
      ],
    };
  }
  return {
    icon: "🔴",
    title: "Провайдер отклонил запрос",
    lines: [
      `<b>Что:</b> ${status}.`,
      ...detail,
      visitorsDown,
      "<b>Вероятно:</b> баг в запросе Worker'а (например, после деплоя изменился формат) — сам не пройдёт.",
      next,
    ],
    steps: [
      logs(true),
      {
        text: "Если началось сразу после деплоя — откатить Worker на прошлую версию:",
        cmd: 'npx wrangler rollback --message "rollback: upstream 4xx"',
        after:
          "Выкатывается сразу, без вопросов. Потом revert PR в main, иначе следующий мерж вернёт ошибку. Миграции D1 откат не трогает.",
      },
    ],
  };
}

export type SpikeKind = "spike_429" | "spike_turnstile_fail" | "spike_sessions";

const SPIKE_TEXT: Record<
  SpikeKind,
  { title: string; what: string; cause: string; money: string; setting: string }
> = {
  spike_429: {
    title: "Много отказов 429",
    what: "ответов 429 (лимит сессии или IP)",
    cause:
      "кто-то упирается в лимиты: скрипт перебирает вопросы, или у одного посетителя что-то зациклилось.",
    money:
      "Деньги в безопасности: 429 отдаётся до вызова модели. Но лимиты работают — значит, кто-то настойчив.",
    setting: "alert_429_per_hour",
  },
  spike_turnstile_fail: {
    title: "Много отказов Turnstile",
    what: "неудачных проверок Turnstile",
    cause:
      "попытки открыть сессию без настоящей проверки — бот или поддельные токены.",
    money:
      "Деньги в безопасности: без Turnstile сессию не получить, модель не вызывается.",
    setting: "alert_turnstile_fails_per_hour",
  },
  spike_sessions: {
    title: "Много новых сессий с одного адреса",
    what: "отказов в новой сессии (лимит в час на IP)",
    cause:
      "Turnstile проходят массово — похоже на сервис-решатель капчи. Это уже серьёзнее: такие сессии могут тратить деньги.",
    money: "Бюджет D1 всё равно ограничивает расход, но лучше не ждать.",
    setting: "alert_session_refusals_per_hour",
  },
};

export function spike(
  kind: SpikeKind,
  count: string,
  threshold: number,
  previous: string[],
  /** Sent the moment the threshold was crossed, mid-hour; otherwise by the hourly cron. */
  live = false,
): AlertText {
  const t = SPIKE_TEXT[kind];
  const when = live ? "за текущий час уже" : "за прошедший час";
  return {
    icon: kind === "spike_sessions" ? "🔴" : "🟠",
    title: t.title,
    lines: [
      `<b>Что:</b> ${when} ${t.what}: <b>${count}</b> (порог ${String(threshold)}).`,
      `<b>Часом раньше:</b> ${previous.join(" → ")} (от старого к новому).`,
      `<b>Вероятно:</b> ${t.cause}`,
      t.money,
      "<i>Следующий такой алерт — не раньше чем через час.</i>",
    ],
    steps: [
      logs(false),
      {
        text: "Счётчики всплесков за последние часы:",
        cmd: COMMANDS.counters,
      },
      killSwitch("Атака продолжается"),
      {
        text: "Ложная тревога при нормальном трафике — поднять порог (целое число):",
        cmd: COMMANDS.setting(t.setting, String(threshold * 2)),
        after: AFTER.d1,
      },
    ],
  };
}

export interface DigestNumbers {
  day: string;
  daySpent: number;
  dayCap: string;
  monthSpent: number;
  monthCap: string;
  questions: number;
  spikes: { label: string; total: number }[];
  chatOn: boolean;
}

export function digest(n: DigestNumbers): AlertText {
  return {
    icon: "📊",
    title: "Сводка за сутки",
    lines: [
      `<b>Расход ${n.day}:</b> ${usd(n.daySpent)} (лимит дня $${esc(n.dayCap)}).`,
      `<b>С начала месяца:</b> ${usd(n.monthSpent)} (лимит $${esc(n.monthCap)}).`,
      `<b>Вопросов за 24 ч:</b> ${String(n.questions)} (без удалённых посетителями переписок).`,
      `<b>Отказы за 24 ч:</b> ${n.spikes.map((s) => `${s.label}: ${String(s.total)}`).join(", ")}.`,
      `<b>Чат:</b> ${n.chatOn ? "включён" : "⚠️ ВЫКЛЮЧЕН (chat_enabled = off)"}`,
    ],
    steps: n.chatOn
      ? []
      : [
          {
            text: "Если авария позади — включить чат:",
            cmd: COMMANDS.chatOn,
            after: AFTER.d1,
          },
        ],
  };
}

/** The Worker cut an answer that started to print the prompt (src/leak.ts). */
export function promptLeak(): AlertText {
  return {
    icon: "🟡",
    title: "Ответ с куском промпта оборван",
    lines: [
      "<b>Что:</b> модель начала печатать свои инструкции (8 слов правил подряд, canary или теги промпта) — Worker оборвал ответ до этого куска.",
      "<b>Посетитель:</b> увидел «I can’t answer that…», ответ не сохранён в историю. Остальные посетители не затронуты.",
      "<b>Вероятно:</b> кто-то вытаскивает system prompt (jailbreak). Правила и так лежат в публичном репо, так что утечки данных нет — это сигнал атаки.",
      "<i>Следующий такой алерт — не раньше чем через час.</i>",
    ],
    steps: [
      logs(false),
      {
        text: "Повторяется часто — прогнать red-team по правилам (GitHub, ветка main):",
        cmd: "gh workflow run redteam.yml",
      },
      killSwitch("Идёт массовая атака"),
    ],
  };
}
