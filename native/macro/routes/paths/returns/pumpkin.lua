-- Sentra BSS Route: Pumpkin (Hive Return)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "return:pumpkin",
  kind = "return",
  target = "Pumpkin",
  steps = {
    walk(9, "right"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    tap("camLeft"),
    walk(9, "back"),
    keyDown("back"),
    keyDown("left"),
    wait(2000),
    keyDown("jump"),
    wait(200),
    keyUp("jump"),
    wait(2000),
    keyUp("back"),
    keyUp("left"),
    walk(36, "forward"),
    walk(4.5, "forward", "right"),
    walk(4.5, "forward", "left"),
    walk(27, "forward"),
    walk(3, "forward", "left"),
    walk(85.5, "forward"),
    branch(hiveIs(3), {
      walk(2.7, "back"),
    }, {
      walk(1.5, "back"),
      walk(35, "right"),
      walk(2.7, "back"),
    }),
  },
})
