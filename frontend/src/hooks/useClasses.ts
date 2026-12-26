import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";

/** The vehicle classes of the dataset (the folder names), plus mini_bus. The list can be changed in Settings and is saved on the server, so every computer shows the same one. */
export const DEFAULT_CLASSES = ["auto_rickshaw", "bus", "car", "cycle", "Eicher", "lcv", "mini_bus", "multi_axle", "others_earth_mover", "person", "tracktor", "tracktor_trailer", "Truck", "Truck_2Axle", "Truck_3Axle", "Truck_4Axle", "Truck_6Axle", "two_Wheeler", "van"];

export function useClasses() {
  const [classes, setClasses] = useState<string[]>(DEFAULT_CLASSES);
  useEffect(() => { api.classes().then((r) => { if (r.classes && r.classes.length) setClasses(r.classes); }).catch(() => {}); }, []);
  const save = useCallback(async (list: string[]) => {
    const r = await api.putClasses(list);
    setClasses(r.classes.length ? r.classes : DEFAULT_CLASSES);
  }, []);
  return { classes, save };
}
