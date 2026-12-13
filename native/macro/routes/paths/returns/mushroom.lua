-- Sentra BSS Route: Mushroom (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:mushroom",
  kind = "return",
  target = "Mushroom",
  steps = {
    walk(13.5, "forward"),
    walk(27, "left"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    walk(11.5, "left"),
    walk(72, "forward"),
    branch(hiveIs(3), {
      walk(2.7, "back"),
    }, {
      walk(1.5, "back"),
      walk(35, "right"),
      walk(2.7, "back"),
    }),
  },
})
