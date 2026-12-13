-- Sentra BSS Route: Sunflower (Field Travel)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "field:sunflower",
  kind = "field",
  target = "Sunflower",
  steps = {
    ramp(),
    walk(9, "back"),
    walk(6.75, "back", "right"),
    tap("camRight"),
    tap("camRight"),
    walk(29, "right"),
  },
})
