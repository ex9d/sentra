-- Sentra BSS Route: Blue Flower (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:blueflower",
  kind = "return",
  target = "Blue Flower",
  steps = {
    walk(18, "right"),
    walk(8, "left"),
    walk(65, "forward"),
    walk(10, "right"),
    walk(4, "back"),
    walk(3, "left"),
    tap("camRight"),
    tap("camRight"),
    wait(200),
    keyDown("interact"),
    wait(50),
    keyUp("interact"),
    wait(1500),
    walk(5, "right"),
    walk(2, "left"),
    walk(5, "back", "left"),
    walk(22, "left"),
    walk(3, "right"),
    walk(8, "back"),
    walk(10, "left"),
    walk(10, "right"),
    walk(5, "forward"),
    walk(4, "back"),
  },
})
