const RE = 0.56, RB = 0.72, N = 20, T = 0.065, TAPY = -0.49
const R = y => RE + (RB - RE) * (1 - Math.pow(Math.abs(y), 2.1))
const WOODS = ["#7a5433", "#6b482b", "#84603c", "#5f4128", "#76563a", "#6f5136", "#8a6844"]
const IRON = "#45403d", RUST = "#5d4336", BRASS = "#a5803f"
const HOOPS = [[-0.88, 0.12], [-0.68, 0.085], [-0.27, 0.085], [0.27, 0.085], [0.68, 0.085], [0.88, 0.12]]
const deg = Math.PI / 180
