-- Sentra BSS Route: Spider (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:spider",
  kind = "return",
  target = "Spider",
  steps = {
    walk(22.5, "forward"),
    walk(27, "left"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    walk(64, "forward"),
    walk(5.5, "forward", "right"),
    walk(36, "forward"),
    branch(hiveIs(3), {
      walk(2.7, "back"),
    }, {
      walk(1.5, "back"),
      walk(35, "right"),
      walk(2.7, "back"),
    }),
  },
})
