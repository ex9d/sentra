-- Sentra BSS Route: Coconut (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:coconut",
  kind = "return",
  target = "Coconut",
  steps = {
    walk(20.25, "right"),
    keyDown("back"),
    walk(22.5),
    keyDown("jump"),
    wait(50),
    keyUp("jump"),
    walk(31.5),
    keyUp("back"),
    walk(33.75, "left"),
    walk(13.5, "forward"),
    walk(1.5, "back"),
    walk(10, "right"),
    walk(2.7, "back"),
  },
})
