-- Sentra BSS Route: Cactus (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:cactus",
  kind = "return",
  target = "Cactus",
  steps = {
    walk(8, "back"),
    walk(10, "left", "back"),
    walk(14.5, "back"),
    walk(28, "left"),
    walk(36, "forward"),
    walk(3, "right"),
    walk(4, "forward"),
    walk(4, "left"),
    walk(27, "forward"),
    walk(2.75, "forward", "left"),
    walk(90, "forward"),
    branch(hiveIs(3), {
      walk(2.7, "back"),
    }, {
      walk(1.5, "back"),
      walk(35, "right"),
      walk(2.7, "back"),
    }),
  },
})
