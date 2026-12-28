const blade = (w, t) => [[w, 0], [w * 0.3, t], [-w * 0.3, t], [-w, 0], [-w * 0.3, -t], [w * 0.3, -t]]
return {
  Blade: loft([[0, blade(0.11, 0.022)], [1.3, blade(0.09, 0.018)], [1.62, 0]]).color('#c9ced6'),
  Guard: sweep([[-0.34, 0.06, 0], [-0.18, 0, 0], [0.18, 0, 0], [0.34, 0.06, 0]], rect(0.1, 0.08, 0.02), { scale: [0.6, 1, 1, 0.6] }).color('#b08a3a'),
  Grip: join(cylinder(0.045, 0.46).scale(1, 1, 0.8).move(0, -0.24, 0).color('#4b2a1a'),
    tube(range(41).map((i) => [0.048 * Math.cos(i * 0.9), -0.03 - i * 0.0105, 0.04 * Math.sin(i * 0.9)]), 0.008).color('#6b4226')),
  Pommel: join(sphere([0.085, 0.075, 0.06]).move(0, -0.52, 0), dome(0.03, 0.03).turn(180, 0, 0).move(0, -0.58, 0)).color('#b08a3a'),
}
