import type { NotifyChannelType } from "./types.ts";

export type { NotifyChannelType };

export const CHANNEL_TYPE_LABELS: Record<NotifyChannelType, string> = {
  telegram: "Telegram",
  feishu: "飞书",
  bark: "Bark",
  slack: "Slack",
  dingtalk: "钉钉",
  wecom: "企业微信",
  email: "邮件",
};

export interface ChannelFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  requiredError?: string;
  secret?: boolean;
  placeholder?: string;
  hint?: string;
  url?: "https" | "http";
  numericRange?: { min: number; max: number };
  options?: Array<{ value: string; label: string }>;
  defaultOption?: string;
  switch?: boolean;
}

export interface ChannelGroupSpec {
  title: string;
  fields: ChannelFieldSpec[];
}

export interface ChannelTypeSpec {
  groups: ChannelGroupSpec[];
  defaults?: Record<string, string>;
}

export const CHANNEL_TYPE_SPECS: Record<NotifyChannelType, ChannelTypeSpec> = {
  telegram: {
    groups: [
      {
        title: "凭据",
        fields: [
          {
            key: "bot_token",
            label: "Bot Token",
            required: true,
            secret: true,
            requiredError: "请输入 Bot Token。",
            placeholder: "123456789:ABC…",
          },
          {
            key: "api_endpoint",
            label: "API 地址",
            url: "http",
            placeholder: "https://api.telegram.org",
            hint: "留空使用 https://api.telegram.org。",
          },
        ],
      },
      {
        title: "会话",
        fields: [
          {
            key: "chat_ids",
            label: "会话 ID",
            required: true,
            requiredError: "请输入至少一个会话 ID。",
            hint: "多个会话 ID 请使用逗号分隔。",
          },
          {
            key: "message_thread_id",
            label: "话题 ID",
            hint: "留空发送到主会话。",
          },
        ],
      },
    ],
  },
  feishu: {
    groups: [
      {
        title: "飞书",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/…",
          },
          { key: "sign_secret", label: "签名密钥", secret: true },
        ],
      },
    ],
  },
  bark: {
    groups: [
      {
        title: "Bark",
        fields: [
          {
            key: "server_url",
            label: "服务器地址",
            url: "http",
            placeholder: "https://api.day.app",
            hint: "留空使用 https://api.day.app。",
          },
          {
            key: "device_key",
            label: "设备 Key",
            required: true,
            secret: true,
            requiredError: "请输入设备 Key。",
          },
          { key: "group", label: "分组", placeholder: "Vitals" },
          {
            key: "level",
            label: "通知级别",
            defaultOption: "timeSensitive",
            options: [
              { value: "active", label: "active" },
              { value: "timeSensitive", label: "timeSensitive" },
              { value: "passive", label: "passive" },
              { value: "critical", label: "critical" },
            ],
          },
          { key: "sound", label: "声音" },
          { key: "icon", label: "图标", url: "http", placeholder: "https://…" },
        ],
      },
    ],
    defaults: { level: "timeSensitive" },
  },
  slack: {
    groups: [
      {
        title: "Slack",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            placeholder: "https://hooks.slack.com/services/…",
          },
        ],
      },
    ],
  },
  dingtalk: {
    groups: [
      {
        title: "钉钉",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…",
          },
          { key: "sign_secret", label: "签名密钥", secret: true },
          {
            key: "at_mobiles",
            label: "@手机号",
            hint: "多个手机号请使用逗号分隔。",
          },
          { key: "at_all", label: "@所有人", switch: true },
        ],
      },
    ],
  },
  wecom: {
    groups: [
      {
        title: "企业微信",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            placeholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…",
          },
          {
            key: "mentioned_mobiles",
            label: "@手机号",
            hint: "多个手机号请使用逗号分隔。",
          },
        ],
      },
    ],
  },
  email: {
    groups: [
      {
        title: "服务器",
        fields: [
          {
            key: "host",
            label: "SMTP 服务器",
            required: true,
            requiredError: "请输入 SMTP 服务器地址。",
            placeholder: "smtp.example.com",
          },
          {
            key: "port",
            label: "端口",
            required: true,
            requiredError: "请输入端口号。",
            numericRange: { min: 1, max: 65535 },
            placeholder: "587",
          },
          {
            key: "security",
            label: "连接安全",
            defaultOption: "starttls",
            options: [
              { value: "starttls", label: "starttls" },
              { value: "tls", label: "tls (465)" },
              { value: "none", label: "none" },
            ],
          },
          { key: "username", label: "用户名" },
          { key: "password", label: "密码", secret: true },
        ],
      },
      {
        title: "收发",
        fields: [
          {
            key: "from",
            label: "发件地址",
            required: true,
            requiredError: "请输入发件地址。",
            placeholder: "monitor@example.com",
          },
          { key: "from_name", label: "发件人名称" },
          {
            key: "to",
            label: "收件地址",
            required: true,
            requiredError: "请输入至少一个收件地址。",
            hint: "多个收件地址请使用逗号分隔。",
            placeholder: "ops@example.com",
          },
        ],
      },
    ],
    defaults: { port: "587", security: "starttls" },
  },
};

export const CHANNEL_TYPES = Object.keys(CHANNEL_TYPE_SPECS) as NotifyChannelType[];
