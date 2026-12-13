-- Sentra BSS Route: Mushroom (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:mushroom",
  kind = "field",
  target = "Mushroom",
  steps = {
    ramp(),
    walk(36, "back", "left"),
    tap("camRight"),
    tap("camRight"),
    tap("camRight"),
    tap("camRight"),
    walk(31.5, "forward"),
  },
})
