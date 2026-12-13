-- Sentra BSS Route: Rose (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:rose",
  kind = "return",
  target = "Rose",
  steps = {
    walk(12, "forward"),
    walk(20, "left"),
    walk(8, "right"),
    tap("camLeft"),
    tap("camLeft"),
    walk(35, "left"),
    walk(41, "forward"),
    walk(9, "left"),
    walk(28, "forward"),
    walk(8, "left"),
    walk(6, "forward", "left"),
    walk(6, "forward"),
    walk(1.5, "back"),
    walk(35, "right"),
    walk(2.7, "back"),
  },
})
