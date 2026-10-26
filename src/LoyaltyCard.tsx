import type { ReactNode } from "react";
import { shownStamps, type Card } from "./api";
import Cup from "./Cup";

// The studio's wordmark, from its brand file (Slou-Logo CMYK.ai). It takes the text color.
const LOGO_PATH = "M755.5 181.1C755.5 192.1 746.6 200.9 735.6 200.9L728.3 200.9C717.4 200.9 708.5 192.1 708.5 181.1L708.5 163.3C708.5 152.4 717.4 143.5 728.3 143.5L735.6 143.5C746.6 143.5 755.5 152.4 755.5 163.3L755.5 181.1M749.1 0L714.8 0C646.5 0 591.1 55.4 591.1 123.7L591.1 220.7C591.1 289.1 646.5 344.5 714.8 344.5L749.1 344.5C817.5 344.5 872.9 289.1 872.9 220.7L872.9 123.7C872.9 55.4 817.5 0 749.1 0ZM1052.9 46.7L1052.9 96.4C1052.9 105.6 1045.5 113.1 1036.2 113.1L1022.4 113.1C1013.3 113.1 1006 105.7 1006 96.7L1006 46.7C1006 20.9 985.1 0 959.3 0L935.3 0C909.5 0 888.5 20.9 888.5 46.7L888.5 218.7C888.5 288.2 944.8 344.5 1014.3 344.5L1044.7 344.5C1114.1 344.5 1170.4 288.2 1170.4 218.7L1170.4 46.7C1170.4 20.9 1149.5 0 1123.7 0L1099.7 0C1073.9 0 1052.9 20.9 1052.9 46.7ZM414.8 153.3L414.8 46.3C414.8 20.7 394.1 0 368.5 0L343.7 0C318.1 0 297.4 20.7 297.4 46.3L297.4 199.6L297.4 263.8C297.4 308.3 333.5 344.5 378 344.5L414.8 344.5L519.1 344.5C552.3 344.5 579.2 317.5 579.2 284.3L579.2 259.8C579.2 226.6 552.3 199.6 519.1 199.6L461.1 199.6C435.5 199.6 414.8 178.9 414.8 153.3ZM0 133.1C0 174.1 33.3 191.6 74.3 191.6L199.5 191.6C204.6 191.7 208.9 195 210.5 199.6L59.3 199.6C26.7 199.6 0.2 226.1 0.2 258.7L0.2 285.4C0.2 318 26.7 344.5 59.3 344.5L222.8 344.5C255.3 344.5 281.6 318.2 281.8 285.7L281.8 285.7L281.8 285.4L281.8 211.5L281.8 211.4L281.8 211.4C281.8 170.3 248.5 152.6 207.4 152.6L82.4 152.6C77.3 152.6 72.9 149.4 71.3 144.8L222.8 144.8C255.4 144.8 281.8 118.4 281.8 85.8L281.8 59.1C281.8 26.4 255.4 0 222.8 0L59.3 0C26.7 0 0.2 26.4 0.2 59.1L0 133.1Z";

export function Logo({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <svg className={small ? "logo small" : "logo"} viewBox="0 0 1170.4 344.5" role="img" aria-label={name}>
      <path fill="currentColor" d={LOGO_PATH} />
    </svg>
  );
}

// Mirrors the studio's Apple Wallet pass so the web card and the wallet card look like one product.
export default function LoyaltyCard({ card, studioName, children }: { card: Card; studioName: string; children?: ReactNode }) {
  const filled = shownStamps(card);
  const rewards = card.rewardsAvailable;
  return (
    <article className="pass">
      <header className="pass-head">
        <Logo name={studioName} />
      </header>
      <div className="pass-body">
        <div className="cups" aria-label={`${filled} de ${card.stampsPerReward} sellos`}>
          {Array.from({ length: card.stampsPerReward }, (_, i) => (
            <Cup key={i} filled={i < filled} />
          ))}
        </div>
        <dl className="fields">
          <div>
            <dt>Tus sellos</dt>
            <dd>{filled} de {card.stampsPerReward}</dd>
          </div>
          <div>
            <dt>Recompensas disponibles</dt>
            <dd className={rewards > 0 ? "has-reward" : undefined}>
              {rewards} {rewards === 1 ? "premio" : "premios"}
            </dd>
          </div>
        </dl>
        {children}
      </div>
    </article>
  );
}
