import type { ReactNode } from "react";
import { shownStamps, type Card } from "./api";
import Cup from "./Cup";

export function Logo({ name, small = false }: { name: string; small?: boolean }) {
  return <span className={small ? "logo small" : "logo"}>{name.toUpperCase()}</span>;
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
