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
  labelEn?: string;
  required?: boolean;
  requiredError?: string;
  requiredErrorEn?: string;
  secret?: boolean;
  placeholder?: string;
  hint?: string;
  hintEn?: string;
  url?: "https" | "http";
  numericRange?: { min: number; max: number };
  options?: Array<{ value: string; label: string; labelEn?: string }>;
  defaultOption?: string;
  switch?: boolean;
}

interface ChannelGroupSpec {
  title: string;
  titleEn?: string;
  fields: ChannelFieldSpec[];
}

interface ChannelTypeSpec {
  groups: ChannelGroupSpec[];
  defaults?: Record<string, string>;
}

export const CHANNEL_TYPE_SPECS: Record<NotifyChannelType, ChannelTypeSpec> = {
  telegram: {
    groups: [
      {
        title: "凭据",
        titleEn: "Credentials",
        fields: [
          {
            key: "bot_token",
            label: "Bot Token",
            labelEn: "Bot Token",
            required: true,
            secret: true,
            requiredError: "请输入 Bot Token。",
            requiredErrorEn: "Enter a Bot Token.",
            placeholder: "123456789:ABC…",
          },
          {
            key: "api_endpoint",
            label: "API 地址",
            labelEn: "API Endpoint",
            url: "http",
            placeholder: "https://api.telegram.org",
            hint: "留空使用 https://api.telegram.org。",
            hintEn: "Leave blank to use https://api.telegram.org.",
          },
        ],
      },
      {
        title: "会话",
        titleEn: "Chat",
        fields: [
          {
            key: "chat_ids",
            label: "会话 ID",
            labelEn: "Chat IDs",
            required: true,
            requiredError: "请输入至少一个会话 ID。",
            requiredErrorEn: "Enter at least one Chat ID.",
            hint: "多个会话 ID 请使用逗号分隔。",
            hintEn: "Separate multiple Chat IDs with commas.",
          },
          {
            key: "message_thread_id",
            label: "话题 ID",
            labelEn: "Topic / Thread ID",
            hint: "留空发送到主会话。",
            hintEn: "Leave blank to send to the main chat.",
          },
        ],
      },
    ],
  },
  feishu: {
    groups: [
      {
        title: "飞书",
        titleEn: "Feishu / Lark",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            labelEn: "Webhook URL",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            requiredErrorEn: "Enter a Webhook URL.",
            placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/…",
          },
          { key: "sign_secret", label: "签名密钥", labelEn: "Signing Secret", secret: true },
        ],
      },
    ],
  },
  bark: {
    groups: [
      {
        title: "Bark",
        titleEn: "Bark",
        fields: [
          {
            key: "server_url",
            label: "服务器地址",
            labelEn: "Server URL",
            url: "http",
            placeholder: "https://api.day.app",
            hint: "留空使用 https://api.day.app。",
            hintEn: "Leave blank to use https://api.day.app.",
          },
          {
            key: "device_key",
            label: "设备 Key",
            labelEn: "Device Key",
            required: true,
            secret: true,
            requiredError: "请输入设备 Key。",
            requiredErrorEn: "Enter a Device Key.",
          },
          { key: "group", label: "分组", labelEn: "Group", placeholder: "Vitals" },
          {
            key: "level",
            label: "通知级别",
            labelEn: "Priority Level",
            defaultOption: "timeSensitive",
            options: [
              { value: "active", label: "默认 (active)", labelEn: "Active" },
              {
                value: "timeSensitive",
                label: "时效性 (timeSensitive)",
                labelEn: "Time Sensitive",
              },
              { value: "passive", label: "静默 (passive)", labelEn: "Passive" },
              { value: "critical", label: "重要警告 (critical)", labelEn: "Critical" },
            ],
          },
          { key: "sound", label: "声音", labelEn: "Sound" },
          {
            key: "icon",
            label: "图标",
            labelEn: "Icon URL",
            url: "http",
            placeholder: "https://…",
          },
        ],
      },
    ],
    defaults: { level: "timeSensitive" },
  },
  slack: {
    groups: [
      {
        title: "Slack",
        titleEn: "Slack",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            labelEn: "Webhook URL",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            requiredErrorEn: "Enter a Webhook URL.",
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
        titleEn: "DingTalk",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            labelEn: "Webhook URL",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            requiredErrorEn: "Enter a Webhook URL.",
            placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…",
          },
          { key: "sign_secret", label: "签名密钥", labelEn: "Signing Secret", secret: true },
          {
            key: "at_mobiles",
            label: "@手机号",
            labelEn: "Mention Phone Numbers",
            hint: "多个手机号请使用逗号分隔。",
            hintEn: "Separate multiple numbers with commas.",
          },
          { key: "at_all", label: "@所有人", labelEn: "Mention Everyone", switch: true },
        ],
      },
    ],
  },
  wecom: {
    groups: [
      {
        title: "企业微信",
        titleEn: "WeCom",
        fields: [
          {
            key: "webhook",
            label: "Webhook 地址",
            labelEn: "Webhook URL",
            required: true,
            secret: true,
            url: "https",
            requiredError: "请输入 Webhook 地址。",
            requiredErrorEn: "Enter a Webhook URL.",
            placeholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…",
          },
          {
            key: "mentioned_mobiles",
            label: "@手机号",
            labelEn: "Mention Phone Numbers",
            hint: "多个手机号请使用逗号分隔。",
            hintEn: "Separate multiple numbers with commas.",
          },
        ],
      },
    ],
  },
  email: {
    groups: [
      {
        title: "服务器",
        titleEn: "SMTP Server",
        fields: [
          {
            key: "host",
            label: "SMTP 服务器",
            labelEn: "SMTP Host",
            required: true,
            requiredError: "请输入 SMTP 服务器地址。",
            requiredErrorEn: "Enter an SMTP host.",
            placeholder: "smtp.example.com",
          },
          {
            key: "port",
            label: "端口",
            labelEn: "Port",
            required: true,
            requiredError: "请输入端口号。",
            requiredErrorEn: "Enter a port number.",
            numericRange: { min: 1, max: 65535 },
            placeholder: "587",
          },
          {
            key: "security",
            label: "连接安全",
            labelEn: "Encryption",
            defaultOption: "starttls",
            options: [
              { value: "starttls", label: "STARTTLS", labelEn: "STARTTLS" },
              { value: "tls", label: "TLS (465)", labelEn: "TLS (465)" },
              { value: "none", label: "无加密", labelEn: "None" },
            ],
          },
          { key: "username", label: "用户名", labelEn: "Username" },
          { key: "password", label: "密码", labelEn: "Password", secret: true },
        ],
      },
      {
        title: "收发",
        titleEn: "Sender & Recipients",
        fields: [
          {
            key: "from",
            label: "发件地址",
            labelEn: "From Address",
            required: true,
            requiredError: "请输入发件地址。",
            requiredErrorEn: "Enter a sender address.",
            placeholder: "monitor@example.com",
          },
          { key: "from_name", label: "发件人名称", labelEn: "From Name" },
          {
            key: "to",
            label: "收件地址",
            labelEn: "To Addresses",
            required: true,
            requiredError: "请输入至少一个收件地址。",
            requiredErrorEn: "Enter at least one recipient address.",
            hint: "多个收件地址请使用逗号分隔。",
            hintEn: "Separate multiple addresses with commas.",
            placeholder: "ops@example.com",
          },
        ],
      },
    ],
    defaults: { port: "587", security: "starttls" },
  },
};

export const CHANNEL_TYPES = Object.keys(CHANNEL_TYPE_SPECS) as NotifyChannelType[];
