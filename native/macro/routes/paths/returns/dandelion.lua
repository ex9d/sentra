-- Sentra BSS Route: Dandelion (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:dandelion",
  kind = "return",
  target = "Dandelion",
  steps = {
    tap("camRight"),
    tap("camRight"),
    walk(13.5, "forward"),
    walk(42, "right"),
    walk(28, "forward"),
    walk(1.5, "back"),
    walk(35, "right"),
    walk(2.7, "back"),
  },
})
