import { CanvasTexture, SRGBColorSpace } from "three";
import { cardRank, redSuit } from "@/lib/hand";

type Ink = CanvasRenderingContext2D;
const ivory = "#fffaf0";
const gold = "#e9c16f";
const navy = "#101727";

function print(width: number, height: number, draw: (c: Ink) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d")!;
  c.textAlign = "center";
  c.textBaseline = "middle";
  draw(c);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function circle(c: Ink, x: number, y: number, radius: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, radius, 0, 2 * Math.PI);
  c.fill();
}

function line(c: Ink, width: number, color: string) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function emblem(c: Ink) {
  for (const sign of [-1, 1]) {
    c.save();
    c.scale(sign, 1);
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.moveTo(26 + 5 * i, -9 + 10 * i);
      c.bezierCurveTo(52, -12 + 10 * i, 72, -29 + 13 * i, 110 - 13 * i, -29 + 13 * i);
      c.quadraticCurveTo(84 - i * 8, -8 + 12 * i, 35, -4 + 11 * i);
      c.fill();
    }
    c.restore();
  }
  c.font = "74px Georgia, serif";
  c.fillText("♠", 0, 1);
}

export function feltPrint() {
  return print(1024, 384, c => {
    c.translate(512, 185);
    c.fillStyle = "#e7ca86";
    c.save();
    c.translate(0, -89);
    c.scale(1.12, 1.12);
    emblem(c);
    c.restore();
    c.font = "bold 105px Georgia, serif";
    [..."FLYPOKER"].forEach((letter, i) => c.fillText(letter, (i - 3.5) * 102 + (i < 3 ? -27 : 23), 16));
    c.font = "bold 31px Arial, sans-serif";
    [..."NO LIMIT HOLD’EM"].forEach((letter, i) => c.fillText(letter, (i - 7.5) * 32, 113));
    for (const sign of [-1, 1]) {
      c.fillRect(275 * sign, 111, 140 * sign, 3);
      c.fillRect(141 * sign, -89, 274 * sign, 3);
    }
  });
}

function back(c: Ink) {
  c.fillStyle = "#721323";
  c.fillRect(12, 12, 296, 424);
  c.save();
  c.translate(160, 224);
  for (const angle of [-0.75, 0.75]) {
    c.save();
    c.beginPath();
    c.rect(-135, -200, 270, 400);
    c.clip();
    c.rotate(angle);
    for (let i = -250; i <= 250; i += 12) {
      c.beginPath();
      c.moveTo(i, -270);
      c.lineTo(i, 270);
      line(c, 1.8, "#e2a478");
    }
    c.restore();
  }
  c.strokeStyle = gold;
  c.lineWidth = 3;
  c.strokeRect(-140, -204, 280, 408);
  circle(c, 0, 0, 90, gold);
  circle(c, 0, 0, 85, "#571828");
  c.fillStyle = ivory;
  c.scale(0.7, 0.7);
  emblem(c);
  c.restore();
}

const pips: Record<string, number[][]> = {
  "2": [[0, -1], [0, 1]],
  "3": [[0, -1], [0, 0], [0, 1]],
  "4": [[-1, -1], [1, -1], [-1, 1], [1, 1]],
};
pips["5"] = [...pips["4"], [0, 0]];
pips["6"] = [...pips["4"], [-1, 0], [1, 0]];
pips["7"] = [...pips["6"], [0, -0.5]];
pips["8"] = [...pips["7"], [0, 0.5]];
pips["9"] = [...pips["4"], [-1, -1/3], [1, -1/3], [-1, 1/3], [1, 1/3], [0, 0]];
pips["10"] = [...pips["9"].slice(0, 8), [0, -2/3], [0, 2/3]];

function court(c: Ink, rank: string, suit: string, ink: string) {
  c.fillStyle = navy;
  c.fillRect(-82, -148, 164, 296);
  for (let i = 0; i < 2; i++) {
    c.rotate(Math.PI);
    c.fillStyle = gold;
    c.beginPath();
    c.moveTo(-73, -132);
    c.lineTo(-39, -110);
    c.lineTo(-9, -141);
    c.lineTo(18, -110);
    c.lineTo(55, -132);
    c.lineTo(40, -92);
    c.lineTo(-58, -92);
    c.fill();
    c.fillStyle = "#ddae69";
    c.fillRect(-35, -86, 75, 49);
    c.fillStyle = navy;
    c.fillRect(10, -75, 20, 6);
    c.fillRect(19, -53, 24, 5);
    c.fillStyle = "#bc2036";
    c.beginPath();
    c.moveTo(-74, -67);
    c.lineTo(50, 0);
    c.lineTo(-74, 0);
    c.fill();
    c.font = "bold 76px Georgia";
    c.fillStyle = ivory;
    c.fillText(rank, -38, -29);
    circle(c, 46, -23, 26, ivory);
    c.fillStyle = ink;
    c.font = "42px Georgia, serif";
    c.fillText(suit, 46, -21);
  }
}

export function cardPrint(card: string) {
  return print(320, 448, c => {
    c.fillStyle = ivory;
    c.fillRect(0, 0, 320, 448);
    if (!card) return back(c);
    const ink = redSuit(card) ? "#bf1028" : "#090e19";
    const rank = cardRank(card);
    const suit = card.slice(-1);
    c.translate(160, 224);
    c.fillStyle = ink;
    for (let i = 0; i < 2; i++) {
      c.rotate(Math.PI);
      c.font = "bold 94px Georgia, serif";
      c.fillText(rank, -114, -162, 82);
      c.font = "78px Georgia, serif";
      c.fillText(suit, -114, -83);
    }
    if (rank === "A") {
      c.font = "170px Georgia, serif";
      c.fillText(suit, 0, 0);
    } else if (pips[rank]) {
      c.font = "78px Georgia, serif";
      for (const [x, y] of pips[rank]) {
        c.save();
        c.translate(58 * x, 139 * y);
        if (y > 0) c.rotate(Math.PI);
        c.fillText(suit, 0, 0);
        c.restore();
      }
    } else court(c, rank, suit, ink);
  });
}

export const clay: Record<number, string> = { 1: "#eae3d5", 5: "#ca2031", 25: "#078b65", 100: "#152231", 500: "#763ca8" };

export function chipPrint(value: number) {
  return print(256, 256, c => {
    c.translate(128, 128);
    const dealer = value === 0;
    const body = dealer ? ivory : clay[value];
    const inlay = value <= 1 ? navy : ivory;
    circle(c, 0, 0, 184, body);
    if (!dealer) {
      for (let i = 0; i < 8; i++) {
        c.rotate(Math.PI / 4);
        c.fillStyle = inlay;
        c.fillRect(-13, -136, 26, 45);
        c.fillStyle = gold;
        c.fillRect(-2, -136, 4, 45);
      }
    }
    circle(c, 0, 0, 92, inlay);
    circle(c, 0, 0, 87, body);
    circle(c, 0, 0, 77, gold);
    circle(c, 0, 0, 72, dealer ? ivory : navy);
    c.fillStyle = dealer ? navy : ivory;
    c.font = dealer ? "bold 98px Georgia" : "bold 64px Arial";
    c.fillText(dealer ? "D" : String(value), 0, 4, 126);
  });
}
