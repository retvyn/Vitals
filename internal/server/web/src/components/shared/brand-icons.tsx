import { useId } from "react";
import { Mail } from "lucide-react";
import type { NotifyChannelType } from "@/lib/types";

export interface BrandIconProps {
  className?: string;
}

export function TelegramIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path
        fill="#26A5E4"
        d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
      />
    </svg>
  );
}

export function FeishuIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <g transform="scale(1.5)">
        <path
          d="M8.56 8.26l.03-.03c.02-.02.04-.04.07-.06l.04-.05.84-.82.97-.95c.46-.43.98-.8 1.54-1.09.2-.1.4-.18.61-.25.03-.01.06-.02.09-.03-.27-1.07-.77-2.06-1.46-2.92a.72.72 0 0 0-.55-.27H3.95a.11.11 0 0 0-.11.11c0 .03.02.06.04.08 1.92 1.41 3.51 3.22 4.67 5.3l.01-.02Z"
          fill="#00D6B9"
        />
        <path
          d="M6.32 13.22c2.91 0 5.44-1.6 6.76-3.97l.14-.26c-.28.5-.66.93-1.1 1.29-.89.73-1.97 1.22-3.13 1.35-.73.08-1.48-.05-2.17-.27L6.53 9.34C4.8 8.47 3.24 7.31 1.92 5.9a.09.09 0 0 0-.15.07v5.37c0 .24.12.46.31.59 1.26.84 2.75 1.29 4.24 1.29Z"
          fill="#3370FF"
        />
        <path
          d="M14.87 6.22a3.8 3.8 0 0 0-3.16-.29c-.74.22-1.42.61-2 1.15L8.46 8.36c-.49.44-1.03.82-1.61 1.13l1.39.6c.88.35 1.82.58 2.77.55.98-.03 1.93-.43 2.66-1.12.31-.29.58-.63.78-1.01l.72-1.44c.22-.48.52-.91.89-1.28Z"
          fill="#133C9A"
        />
      </g>
    </svg>
  );
}

export function DingtalkIcon({ className }: BrandIconProps) {
  const uid = useId();
  const clipId = `dt-clip-${uid}`;
  const maskId = `dt-mask-${uid}`;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <g transform="translate(-0.387 -0.774) scale(0.7742)">
        <defs>
          <path id={clipId} d="M0 0h20.025v31H0z" />
        </defs>
        <g transform="translate(6 1)" fill="none" fillRule="evenodd">
          <mask id={maskId} fill="#fff">
            <use href={`#${clipId}`} />
          </mask>
          <path
            d="M18.975 14.517C13.963 10.704 8.313 5.654 2.118.24 1.63-.187 1.197-.02.98.548-.416 4.18.936 7.405 3.123 9.265c2.195 1.867 5.459 3.586 7.458 4.498.078.035.01.148-.069.114C6.84 12.283 4.285 11.132.82 8.5c-.373-.284-.75-.174-.796.38-.283 3.472 1.972 6.198 4.489 7.12 1.557.571 3.261.887 4.842 1.075.082.01.064.13-.02.13-2.036.007-4.497-.474-6.626-1.28-.45-.17-.605.183-.535.463.363 1.467 2.205 3.71 5.136 4.18.548.089 1.133.1 1.653.085.124-.003.154.064.114.158 0 0-1.992 3.362-2.079 3.505-.068.112-.026.202.115.202h2.628c.121 0 .196.077.134.179-.062.101-3.509 5.733-3.672 6.002-.142.234.026.413.292.22l11.597-8.365c.144-.104.11-.245-.093-.245h-2.357c-.153 0-.188-.101-.083-.205.105-.103 2.675-2.627 3.587-3.57.952-.986 1.438-2.792-.171-4.016"
            fill="#007FFF"
            mask={`url(#${maskId})`}
          />
        </g>
      </g>
    </svg>
  );
}

export function WecomIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <g transform="translate(-0.236 -0.126) scale(0.7864)">
        <path
          d="M13.053 2.7c7.033 0 12.754 4.954 12.754 11.084 0 .224-.01.445-.021.667l-.01.136-.102-.09a2.554 2.554 0 0 0-2.532-.504l-.091.03v-.451c-.16-4.558-4.573-8.24-10-8.24-1.13 0-2.217.16-3.232.454l-.43.133C5.673 7.164 3.05 10.241 3.05 13.821c0 2.52 1.3 4.788 3.365 6.348l.094.081a.9.9 0 0 1 .263.667l-.012.124-.351 1.996a.172.172 0 0 0 .254.178l2.293-1.323.085-.042c.2-.088.424-.1.633-.037l.4.115a11.53 11.53 0 0 0 2.98.385 11.59 11.59 0 0 0 3.437-.518l.073-.021.012.076a2.57 2.57 0 0 0 1.63 1.956l.166.064-.167.063a14.35 14.35 0 0 1-5.151.942 14.48 14.48 0 0 1-3.792-.5l-3.79 1.848a.96.96 0 0 1-1.374-.963l.345-3.292C1.9 19.938.3 17.025.3 13.788.3 7.653 6.018 2.7 13.054 2.7z"
          fill="#0082EF"
        />
        <circle cx="24" cy="17.2" r="2.1" fill="#2DBC00" />
        <circle cx="28.3" cy="21.3" r="2.1" fill="#0082EF" />
        <circle cx="24" cy="25.5" r="2.1" fill="#FB6500" />
        <circle cx="19.8" cy="21.3" r="2.1" fill="#FFCC00" />
      </g>
    </svg>
  );
}

export function BarkIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <rect width="24" height="24" rx="5.5" fill="#FF453A" />
      <path
        d="M12 5.5a4.5 4.5 0 0 0-4.5 4.5v2.6c0 .7-.3 1.4-.8 1.9l-.7.7c-.3.3-.1.8.3.8h11.4c.4 0 .6-.5.3-.8l-.7-.7c-.5-.5-.8-1.2-.8-1.9V10A4.5 4.5 0 0 0 12 5.5Z"
        fill="#FFFFFF"
      />
      <path d="M10.2 17.3a1.9 1.9 0 0 0 3.6 0h-3.6Z" fill="#FFFFFF" />
    </svg>
  );
}

export function SlackIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path
        fill="#E01E5A"
        d="M6 15a2 2 0 1 1-2-2h2v2Zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5Z"
      />
      <path
        fill="#36C5F0"
        d="M9 6a2 2 0 1 1 2-2v2H9Zm0 1a2 2 0 1 1 0 4H4a2 2 0 1 1 0-4h5Z"
      />
      <path
        fill="#2EB67D"
        d="M18 9a2 2 0 1 1 2 2h-2V9Zm-1 0a2 2 0 1 1-4 0V4a2 2 0 1 1 4 0v5Z"
      />
      <path
        fill="#ECB22E"
        d="M15 18a2 2 0 1 1-2 2v-2h2Zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5Z"
      />
    </svg>
  );
}

export function GitHubIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path
        fill="currentColor"
        d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.08 11.08 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"
      />
    </svg>
  );
}

export function OIDCIcon({ className }: BrandIconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12.5 4v15m-3.6-1.5a6.5 4.2 0 1 1 7.8-.2m2.3-4.6-2.8-1.4 1.2-2.7"
      />
    </svg>
  );
}

export function NotifyChannelIcon({
  type,
  className = "size-4",
}: {
  type: NotifyChannelType;
  className?: string;
}) {
  switch (type) {
    case "telegram":
      return <TelegramIcon className={className} />;
    case "feishu":
      return <FeishuIcon className={className} />;
    case "dingtalk":
      return <DingtalkIcon className={className} />;
    case "wecom":
      return <WecomIcon className={className} />;
    case "bark":
      return <BarkIcon className={className} />;
    case "slack":
      return <SlackIcon className={className} />;
    default:
      return <Mail aria-hidden="true" className={className} />;
  }
}
