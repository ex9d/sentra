-- Sentra BSS Route: Dandelion (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:dandelion",
  kind = "field",
  target = "Dandelion",
  steps = {
    ramp(),
    walk(39, "back", "left"),
    walk(14, "left"),
    tap("camLeft"),
    tap("camLeft"),
  },
})
