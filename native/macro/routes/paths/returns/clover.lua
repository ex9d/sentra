-- Sentra BSS Route: Clover (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:clover",
  kind = "return",
  target = "Clover",
  steps = {
    walk(18, "forward"),
    walk(36, "right"),
    walk(4.5, "back"),
    walk(50.5, "right"),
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
