export type Product = {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  unit: string;
  img: string;
  label: string;
  desc: string;
  minQuantity?: number;
  // Fields used by dynamically added products from DB
  image_url?: string;
  description?: string;
  /** Total aquarium biomass available (shared pool for all products) */
  stockKg?: number;
  /** Whether the shop is currently within operating hours (8 AM–8 PM IST) */
  isOpen?: boolean;
};

export const products: Product[] = [
  {
    id: "gutted-trout",
    name: "Premium Gutted Rainbow Trout (Chef-Cut Pieces)",
    price: 580,
    originalPrice: 650,
    unit: "Kg",
    label: "CLEANED & CHEF-CUT",
    desc: "Weighed live whole (₹540/kg) + ₹40/kg hygienic descaling, gutting & chef-cutting. Yields ~800g–850g clean pan-ready steaks per kg ordered, packed in 100% food-grade biodegradable polythene (0% ice).",
    img: "/images/gutted-trout-v2.webp",
    minQuantity: 2,
  },
];
