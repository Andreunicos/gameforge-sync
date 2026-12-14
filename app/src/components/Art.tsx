// Arte da marca Wolforge: o lobo facetado (mesmos pontos do site, em SVG parado) e os ícones das salas.
const P = {
  A: [14, 2], B: [26, 20], C: [38, 20], D: [50, 2], E: [8, 30], F: [56, 30], G: [12, 43], H: [52, 43],
  I: [32, 40], J: [22, 48], K: [42, 48], L: [32, 62], M: [32, 18], N: [20, 31], O: [44, 31], Q: [32, 70],
  R1: [0, 37], R2: [4, 50], R3: [15, 57], R4: [64, 37], R5: [60, 50], R6: [49, 57], S1: [6, 18], S2: [58, 18],
} as const;

const MOON = "#e6eef8", MIST = "#b0bfd2", SLATE = "#7d90a8", STEEL = "#5a6b82", NIGHT = "#414f62", DEEP = "#2d3846", EMBER = "#c2551f";

// ordem = de trás para a frente
const FACES: [keyof typeof P, keyof typeof P, keyof typeof P, string][] = [
  ["E", "R1", "G", STEEL], ["R1", "R2", "G", NIGHT], ["G", "R2", "R3", STEEL], ["G", "R3", "Q", DEEP],
  ["F", "H", "R4", NIGHT], ["R4", "H", "R5", DEEP], ["H", "R6", "R5", NIGHT], ["H", "Q", "R6", DEEP],
  ["A", "S1", "E", NIGHT], ["D", "F", "S2", DEEP], ["A", "E", "N", STEEL], ["D", "O", "F", NIGHT],
  ["N", "G", "E", STEEL], ["O", "F", "H", NIGHT], ["A", "N", "B", SLATE], ["D", "C", "O", STEEL],
  ["G", "L", "Q", EMBER], ["L", "H", "Q", EMBER], ["G", "J", "L", SLATE], ["K", "H", "L", STEEL],
  ["N", "J", "G", SLATE], ["O", "H", "K", STEEL], ["B", "I", "N", SLATE], ["C", "O", "I", STEEL],
  ["N", "I", "J", MIST], ["O", "K", "I", SLATE], ["B", "M", "I", MOON], ["M", "C", "I", MIST],
  ["J", "I", "L", MOON], ["I", "K", "L", MIST],
];

export function Wolf({ size }: { size: number }) {
  return (
    <svg className="wolf" width={size} height={size * 1.1} viewBox="-1 0 66 72" aria-hidden>
      {FACES.map(([a, b, c, fill]) => (
        <polygon key={a + b + c} points={`${P[a]} ${P[b]} ${P[c]}`} fill={fill} stroke="#8fa6c4" strokeOpacity="0.35" strokeWidth="0.3" />
      ))}
      <path className="wolf-eyes" fill="#ffb15e" d="M16.5 31.5 27.5 35 19.5 36.5ZM47.5 31.5 44.5 36.5 36.5 35Z" />
    </svg>
  );
}

// Ícone da sala: cristal facetado; a cor muda conforme o id.
const HUES = ["#ff6a2b", "#2bd1a0", "#5b8cff", "#9a6bff", "#8bd14a", "#ffb15e"];

export function RoomIcon({ seed }: { seed: string }) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <svg className="room-icon" width="30" height="30" viewBox="0 0 24 24" fill={HUES[h % HUES.length]} aria-hidden>
      <path d="M12 2 21 8 12 12Z" />
      <path d="M12 2 3 8 12 12Z" opacity="0.75" />
      <path d="M3 8V16L12 22V12Z" opacity="0.5" />
      <path d="M21 8V16L12 22V12Z" opacity="0.3" />
    </svg>
  );
}

export function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}
