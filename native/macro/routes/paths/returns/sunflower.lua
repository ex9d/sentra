-- Sentra BSS Route: Sunflower (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:sunflower",
  kind = "return",
  target = "Sunflower",
  steps = {
    tap("camLeft"),
    tap("camLeft"),
    walk(13.5, "right"),
    walk(45, "forward"),
    walk(2.25, "back"),
    walk(25, "forward", "left"),
    walk(13.5, "forward"),
    walk(1.5, "back"),
    walk(10, "right"),
    walk(2.7, "back"),
  },
})
