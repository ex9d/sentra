-- Sentra BSS Route: Honey Dispenser (Collection Trip)
-- Coordinate frame: hive-facing yaw 0; 1 tile = 4 studs at calibrated unbuffed speed

return route({
  key = "collect:honeydis",
  kind = "collect",
  target = "Honey Dispenser",
  steps = {
    walk(1, "forward"),
    walk(HoneyDispenserDistance, "left"),
    walk(2, "back", "right"),
    walk(2, "back"),
  },
})
