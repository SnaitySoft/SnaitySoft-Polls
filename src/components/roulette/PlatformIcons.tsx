import { TwitchIcon, YouTubeIcon, KickIcon } from "@/components/icons/BrandIcons";
import { VotePlatform } from "@/lib/poll/types";

const ICONS: Record<VotePlatform, { Icon: typeof TwitchIcon; className: string; name: string }> = {
  twitch: { Icon: TwitchIcon, className: "text-[#a970ff]", name: "Twitch" },
  youtube: { Icon: YouTubeIcon, className: "text-[#ff3b3b]", name: "YouTube" },
  kick: { Icon: KickIcon, className: "text-[#53fc18]", name: "Kick" },
};

// The brand mark of every platform a giveaway participant joined from, in brand color —
// or plain white (`mono`) where it sits on the purple highlight bar.
export function PlatformIcons({
  platforms,
  size = 12,
  mono = false,
}: {
  platforms: VotePlatform[];
  size?: number;
  mono?: boolean;
}) {
  if (platforms.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 shrink-0">
      {platforms.map((p) => {
        const { Icon, className, name } = ICONS[p];
        return (
          <span key={p} title={name} className="inline-flex">
            <Icon size={size} className={mono ? "text-white" : className} />
          </span>
        );
      })}
    </span>
  );
}
