import {
  Baby,
  Bath,
  Bed,
  Bike,
  Brush,
  Calendar,
  Car,
  Droplets,
  Dumbbell,
  FileText,
  Flame,
  Flower2,
  Hammer,
  Heart,
  House,
  Laptop,
  Leaf,
  Lightbulb,
  Mail,
  PawPrint,
  Pill,
  Plug,
  Receipt,
  Recycle,
  Refrigerator,
  Shield,
  Shirt,
  ShoppingCart,
  Smartphone,
  Sofa,
  SprayCan,
  Star,
  Tag,
  Thermometer,
  Trash2,
  Trees,
  Utensils,
  Wallet,
  WashingMachine,
  Wrench,
} from 'lucide-react';

/**
 * The icons a category can have, in picker order: rooms, then the chores and upkeep of a home,
 * then the rest of life. Names are stored on rows, so rename one only with a data migration.
 */
const CATEGORY_ICON_COMPONENTS = {
  house: House,
  utensils: Utensils,
  bath: Bath,
  bed: Bed,
  sofa: Sofa,
  'spray-can': SprayCan,
  brush: Brush,
  'washing-machine': WashingMachine,
  shirt: Shirt,
  refrigerator: Refrigerator,
  'trash-2': Trash2,
  recycle: Recycle,
  droplets: Droplets,
  leaf: Leaf,
  'flower-2': Flower2,
  trees: Trees,
  wrench: Wrench,
  hammer: Hammer,
  plug: Plug,
  lightbulb: Lightbulb,
  thermometer: Thermometer,
  flame: Flame,
  car: Car,
  bike: Bike,
  wallet: Wallet,
  receipt: Receipt,
  'file-text': FileText,
  mail: Mail,
  heart: Heart,
  pill: Pill,
  dumbbell: Dumbbell,
  'paw-print': PawPrint,
  baby: Baby,
  'shopping-cart': ShoppingCart,
  laptop: Laptop,
  smartphone: Smartphone,
  shield: Shield,
  calendar: Calendar,
  star: Star,
} as const;

export type CategoryIconName = keyof typeof CATEGORY_ICON_COMPONENTS;

export const CATEGORY_ICONS = Object.keys(CATEGORY_ICON_COMPONENTS) as CategoryIconName[];

/** A name for each icon, from its key: `spray-can` reads "Spray can". */
export function iconName(icon: string) {
  const words = icon.replace(/-\d+$/, '').replaceAll('-', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A category's icon. One this app does not know, from a newer one, shows as a tag. */
export function CategoryIcon({ name, className }: { name: string | null; className?: string }) {
  const Icon =
    (name !== null && CATEGORY_ICON_COMPONENTS[name as CategoryIconName]) || (Tag as typeof House);
  return <Icon className={className} aria-hidden />;
}
