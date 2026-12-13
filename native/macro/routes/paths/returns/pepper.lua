-- Sentra BSS Route: Pepper (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:pepper",
  kind = "return",
  target = "Pepper",
  steps = {
    walk(42, "right"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    walk(45, "forward"),
    walk(50, "left"),
    walk(49, "forward"),
    tap("camRight"),
    tap("camRight"),
    walk(13.5, "forward"),
    walk(1.5, "back"),
    walk(10, "right"),
    walk(2.7, "back"),
  },
})
