import { Component } from 'preact';

/**
 * Original playing-card art for MOL card games, drawn as inline SVG (no images, no shared ids) so it scales
 * to any size. Suits: 0 ♠, 1 ♥, 2 ♦, 3 ♣. Ranks 1 (Ace) .. 13 (King). Cards are 200 x 280 units (5:7).
 */
export interface CardLike {
  suit: number;
  rank: number;
}

export const CARD_RATIO = 1.4;
export const SUIT_CHARS = ['♠', '♥', '♦', '♣'] as const;
export const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
const RANK_NAMES = ['', 'Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];

export const isRedSuit = (suit: number) => suit === 1 || suit === 2;
export const suitColor = (suit: number) => (isRedSuit(suit) ? '#c8102e' : '#111');
export const cardName = (c: CardLike) => `${RANK_NAMES[c.rank]} of ${SUIT_NAMES[c.suit]}`;

/** Suit shapes in a 100 x 100 box. */
function SuitShape({ suit, fill }: { suit: number; fill: string }) {
  switch (suit) {
    case 0:
      return (
        <path
          fill={fill}
          d="M50 4C66 22 94 38 94 60c0 14-10 23-22 23-9 0-15-4-19-10 1 11 5 18 13 24H34c8-6 12-13 13-24-4 6-10 10-19 10C16 83 6 74 6 60 6 38 34 22 50 4z"
        />
      );
    case 1:
      return <path fill={fill} d="M50 92C34 76 5 56 5 31 5 16 16 6 29 6c10 0 17 6 21 14 4-8 11-14 21-14 13 0 24 10 24 25 0 25-29 45-45 61z" />;
    case 2:
      return <path fill={fill} d="M50 3C60 20 72 36 88 50 72 64 60 80 50 97 40 80 28 64 12 50 28 36 40 20 50 3z" />;
    default:
      return (
        <g fill={fill}>
          <circle cx="50" cy="27" r="20" />
          <circle cx="27" cy="60" r="20" />
          <circle cx="73" cy="60" r="20" />
          <circle cx="50" cy="52" r="12" />
          <path d="M46 56c0 20-4 30-14 39h36c-10-9-14-19-14-39z" />
        </g>
      );
  }
}

/** A suit symbol centred on (x, y), `size` units across, optionally upside down. */
export function Pip({ suit, x, y, size, flip, fill }: { suit: number; x: number; y: number; size: number; flip?: boolean; fill?: string }) {
  const k = size / 100;
  const t = flip ? `translate(${x + size / 2} ${y + size / 2}) scale(${-k})` : `translate(${x - size / 2} ${y - size / 2}) scale(${k})`;
  return (
    <g transform={t}>
      <SuitShape suit={suit} fill={fill ?? suitColor(suit)} />
    </g>
  );
}

const L = 60;
const C = 100;
const R = 140;
const R4 = [58, 112, 168, 222];
/** Pip positions [x, y] for 2..10 (y > 140 are drawn upside down). */
const PIPS: Record<number, [number, number][]> = {
  2: [[C, 58], [C, 222]],
  3: [[C, 58], [C, 140], [C, 222]],
  4: [[L, 58], [R, 58], [L, 222], [R, 222]],
  5: [[L, 58], [R, 58], [C, 140], [L, 222], [R, 222]],
  6: [[L, 58], [R, 58], [L, 140], [R, 140], [L, 222], [R, 222]],
  7: [[L, 58], [R, 58], [C, 99], [L, 140], [R, 140], [L, 222], [R, 222]],
  8: [[L, 58], [R, 58], [C, 99], [L, 140], [R, 140], [C, 181], [L, 222], [R, 222]],
  9: [...R4.flatMap((y): [number, number][] => [[L, y], [R, y]]), [C, 140]],
  10: [...R4.flatMap((y): [number, number][] => [[L, y], [R, y]]), [C, 85], [C, 195]],
};

const FONT = 'Arial, Helvetica, sans-serif';

function Index({ c, compact }: { c: CardLike; compact?: boolean }) {
  const col = suitColor(c.suit);
  const label = RANK_LABELS[c.rank];
  if (compact) {
    return (
      <g>
        <text x="12" y="74" font-family={FONT} font-weight="bold" font-size="80" letter-spacing={label.length > 1 ? '-6' : '0'} fill={col}>
          {label}
        </text>
        <Pip suit={c.suit} x={160} y={44} size={58} />
      </g>
    );
  }
  const corner = (
    <g>
      <text x="22" y="42" text-anchor="middle" font-family={FONT} font-weight="bold" font-size="34" letter-spacing={label.length > 1 ? '-3' : '0'} fill={col}>
        {label}
      </text>
      <Pip suit={c.suit} x={22} y={62} size={24} />
    </g>
  );
  return (
    <g>
      {corner}
      <g transform="rotate(180 100 140)">{corner}</g>
    </g>
  );
}

/** Headpieces for the court cards: a cap for the Jack, a tiara for the Queen, a crown for the King. */
function Headpiece({ rank, x, y, w }: { rank: number; x: number; y: number; w: number }) {
  const gold = '#d9a91a';
  const s = w / 100;
  const tf = `translate(${x - w / 2} ${y}) scale(${s})`;
  if (rank === 13) {
    return (
      <g transform={tf} stroke="#7a5a00" stroke-width="3" stroke-linejoin="round">
        <path fill={gold} d="M8 60L4 12 28 36 50 4 72 36 96 12 92 60z" />
        <rect x="8" y="58" width="84" height="12" fill={gold} />
        <circle cx="50" cy="40" r="7" fill="#c8102e" />
        <circle cx="26" cy="48" r="5" fill="#2a6ad6" />
        <circle cx="74" cy="48" r="5" fill="#2a6ad6" />
      </g>
    );
  }
  if (rank === 12) {
    return (
      <g transform={tf} stroke="#7a5a00" stroke-width="3" stroke-linejoin="round">
        <path fill={gold} d="M10 66C10 40 30 24 50 14 70 24 90 40 90 66z" />
        <circle cx="50" cy="12" r="8" fill="#e8e8ff" />
        <circle cx="30" cy="44" r="5" fill="#c8102e" />
        <circle cx="50" cy="40" r="6" fill="#2a6ad6" />
        <circle cx="70" cy="44" r="5" fill="#c8102e" />
      </g>
    );
  }
  return (
    <g transform={tf} stroke="#333" stroke-width="3" stroke-linejoin="round">
      <path fill="#2a6ad6" d="M12 66C12 36 30 22 52 22 74 22 90 38 90 66z" />
      <rect x="8" y="56" width="86" height="12" rx="4" fill={gold} />
      <path fill="#c8102e" d="M64 26C70 4 88 0 98 6 86 10 78 18 72 32z" />
    </g>
  );
}

function Court({ c }: { c: CardLike }) {
  const col = suitColor(c.suit);
  const tint = isRedSuit(c.suit) ? '#fdeee6' : '#e8eef8';
  const half = (
    <g>
      <Headpiece rank={c.rank} x={100} y={48} w={56} />
      <text x="100" y="134" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="bold" font-size="64" fill={col}>
        {RANK_LABELS[c.rank]}
      </text>
      <Pip suit={c.suit} x={58} y={66} size={20} />
      <Pip suit={c.suit} x={142} y={66} size={20} />
    </g>
  );
  return (
    <g>
      <rect x="40" y="36" width="120" height="208" rx="6" fill={tint} stroke={col} stroke-width="3" />
      <rect x="46" y="42" width="108" height="196" rx="4" fill="none" stroke="#d9a91a" stroke-width="2" />
      <line x1="48" y1="140" x2="152" y2="140" stroke={col} stroke-width="1.5" stroke-dasharray="4 4" />
      {half}
      <g transform="rotate(180 100 140)">{half}</g>
    </g>
  );
}

function CompactCourt({ c }: { c: CardLike }) {
  const col = suitColor(c.suit);
  return (
    <g>
      <rect x="22" y="100" width="156" height="164" rx="8" fill={isRedSuit(c.suit) ? '#fdeee6' : '#e8eef8'} stroke={col} stroke-width="4" />
      <Headpiece rank={c.rank} x={100} y={112} w={90} />
      <text x="100" y="250" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="bold" font-size="96" fill={col}>
        {RANK_LABELS[c.rank]}
      </text>
    </g>
  );
}

function FaceArt({ c, compact }: { c: CardLike; compact?: boolean }) {
  let body;
  if (compact) {
    body = c.rank > 10 ? <CompactCourt c={c} /> : <Pip suit={c.suit} x={100} y={184} size={c.rank === 1 ? 130 : 112} />;
  } else if (c.rank === 1) {
    body = (
      <g>
        {c.suit === 0 && <circle cx="100" cy="140" r="62" fill="none" stroke="#d9a91a" stroke-width="3" stroke-dasharray="2 6" />}
        <Pip suit={c.suit} x={100} y={140} size={c.suit === 0 ? 96 : 80} />
      </g>
    );
  } else if (c.rank > 10) {
    body = <Court c={c} />;
  } else {
    body = (
      <g>
        {PIPS[c.rank].map(([x, y], i) => (
          <Pip key={i} suit={c.suit} x={x} y={y} size={c.rank > 8 ? 40 : 44} flip={y > 140} />
        ))}
      </g>
    );
  }
  return (
    <svg class="card-svg" viewBox="0 0 200 280" role="img" aria-label={cardName(c)}>
      <rect x="1.5" y="1.5" width="197" height="277" rx="14" fill="#fff" stroke="#7a7a7a" stroke-width="3" />
      <Index c={c} compact={compact} />
      {body}
    </svg>
  );
}

/** A card's face. Skips re-rendering unless the card or size class changes (games re-render a lot while dragging). */
export class CardFace extends Component<{ card: CardLike; compact?: boolean }> {
  shouldComponentUpdate(next: { card: CardLike; compact?: boolean }) {
    const { card, compact } = this.props;
    return next.card.suit !== card.suit || next.card.rank !== card.rank || !!next.compact !== !!compact;
  }
  render() {
    return <FaceArt c={this.props.card} compact={this.props.compact} />;
  }
}

/** The back pattern: a lattice of small diamonds, computed once. */
const LATTICE = (() => {
  let d = '';
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 8; col++) {
      const x = 30 + col * 20 + (row % 2 ? 10 : 0);
      const y = 32 + row * 20;
      if (x > 172) continue;
      d += `M${x} ${y - 8}L${x + 8} ${y}L${x} ${y + 8}L${x - 8} ${y}z`;
    }
  }
  return d;
})();

const backArt = () => (
  <svg class="card-svg" viewBox="0 0 200 280" aria-label="Card back">
    <rect x="1.5" y="1.5" width="197" height="277" rx="14" fill="#fff" stroke="#7a7a7a" stroke-width="3" />
    <rect x="12" y="12" width="176" height="256" rx="8" fill="#14508c" />
    <path d={LATTICE} fill="#1f7f9a" />
    <rect x="18" y="18" width="164" height="244" rx="6" fill="none" stroke="#7fd3e0" stroke-width="3" />
    <circle cx="100" cy="140" r="40" fill="#14508c" stroke="#f5c400" stroke-width="6" />
    <circle cx="100" cy="140" r="31" fill="none" stroke="#7fd3e0" stroke-width="2" />
    <text x="100" y="152" text-anchor="middle" font-family={FONT} font-weight="bold" font-size="32" fill="#fff">
      MOL
    </text>
  </svg>
);

export class CardBack extends Component {
  shouldComponentUpdate() {
    return false;
  }
  render() {
    return backArt();
  }
}
