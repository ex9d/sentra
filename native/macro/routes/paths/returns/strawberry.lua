-- Sentra BSS Route: Strawberry (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:strawberry",
  kind = "return",
  target = "Strawberry",
  steps = {
    tap("camLeft"),
    tap("camLeft"),
    walk(12, "back"),
    walk(15, "back", "left"),
    walk(18, "left"),
    walk(15, "forward"),
    walk(6, "left"),
    walk(95, "forward"),
    branch(hiveIs(3), {
      walk(2.7, "back"),
    }, {
      walk(1.5, "back"),
      walk(35, "right"),
      walk(2.7, "back"),
    }),
  },
})
