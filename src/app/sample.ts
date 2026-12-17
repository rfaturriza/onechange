// An original travel landing page, rendered twice at identical resolution.
export const requested = { x: 54, y: 418, width: 213, height: 76 };
export function sample(after: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 1100;
  canvas.height = 650;
  const c = canvas.getContext("2d")!;
  function text(
    value: string,
    x: number,
    y: number,
    font: string,
    ink = "#202b2a"
  ) {
    c.fillStyle = ink;
    c.font = font;
    c.fillText(value, x, y);
  }
  function rect(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    r = 0
  ) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function arrow(x: number, y: number, size: number, ink = "#202b2a") {
    c.beginPath();
    c.moveTo(x, y + size);
    c.lineTo(x + size, y);
    c.moveTo(x, y);
    c.lineTo(x + size, y);
    c.lineTo(x + size, y + size);
    c.lineWidth = size * 0.16;
    c.strokeStyle = ink;
    c.stroke();
  }
  rect(0, 0, 1100, 650, "#f8f6ed");
  arrow(54, 38, 20);
  text("Altura", 88, 60, "bold 31px Georgia");
  text(
    "Journeys        Our guides        Journal",
    after ? 495 : 470,
    57,
    "18px Helvetica"
  );
  arrow(1028, 44, 13);
  text("Contact", 948, 57, "bold 18px Helvetica");
  rect(50, 96, 1000, 1, "#c6c9be");
  const sky = c.createLinearGradient(0, 137, 0, 592);
  sky.addColorStop(0, "#8ba5b1");
  sky.addColorStop(0.54, "#f8d3a1");
  sky.addColorStop(1, "#f69661");
  c.fillStyle = sky;
  c.fillRect(525, 136, 525, 454);
  c.fillStyle = "#ffe9ae";
  c.beginPath();
  c.arc(858, 284, 68, 0, Math.PI * 2);
  c.fill();
  const peaks = [
    [
      350, 340, 328, 290, 302, 264, 251, 274, 295, 310, 328, 306, 334, 350, 366,
      338,
    ],
    [
      325, 309, 353, 337, 346, 367, 380, 357, 374, 334, 328, 284, 307, 283, 260,
      241,
    ],
    [
      365, 352, 366, 351, 396, 416, 429, 420, 433, 397, 378, 375, 343, 347, 325,
      313,
    ],
    [
      377, 389, 391, 422, 430, 410, 422, 447, 448, 464, 442, 446, 420, 427, 402,
      382,
    ],
    [
      550, 539, 528, 500, 505, 519, 487, 457, 471, 437, 457, 414, 390, 365, 379,
      336,
    ],
    [
      451, 469, 480, 508, 523, 511, 535, 540, 551, 562, 541, 527, 519, 506, 494,
      481,
    ],
  ];
  peaks.forEach((row, i) => {
    c.fillStyle = [
      "#ac9691",
      "#817c83",
      "#596877",
      "#3a555d",
      "#1e383c",
      "#122b2b",
    ][i];
    c.beginPath();
    c.moveTo(525, 590);
    row.forEach((v, j) => c.lineTo(525 + j * 35, v));
    c.lineTo(1050, 590);
    c.fill();
  });
  let seed = 42;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 22000; i++)
    rect(525 + random() * 524, 136 + random() * 453, 1, 1, "#ffffff1a");
  text(
    "01   /   04                                           THE ALPS",
    550,
    560,
    "16px monospace",
    "#fff"
  );
  text("S M A L L   G R O U P   T R E K S", 60, 181, "bold 14px Helvetica");
  text("Go a little", 57, 280, "76px Georgia");
  text("further.", 57, 360, "italic 84px Georgia");
  rect(64, 428, 193, 56, after ? "#cf542e" : "#203937", 28);
  arrow(222, 450, 13, "#fff");
  text("Explore trips", 87, 463, "bold 18px Helvetica", "#fff");
  text("Switzerland     •     7 days", 60, 579, "18px Helvetica");
  return canvas;
}
