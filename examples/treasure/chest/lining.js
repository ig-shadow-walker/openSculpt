const t = 0.012
return {
  'Box lining': join(both(box(1.5, 0.78, t).move(0, -0.165, 0.455)), both(box(t, 0.78, 0.9).move(0.752, -0.165, 0)), box(1.5, t, 0.9).move(0, -0.53, 0)).color('#7a4a26'),
  'Lid lining': join(range(8).map((i) => stave([-76.5, -56.8, -38, -19.2, 0, 19.2, 38, 56.8][i] + 0.4, [-56.8, -38, -19.2, 0, 19.2, 38, 56.8, 76.5][i] - 0.4, 0.46, 0.4715, 1.52)), extrude(slice(0.465, LID + 0.004, 0.58), t).turn(0, 90, 0).move(0.761, 0, 0).mirror('x')).color('#7a4a26'),
}
