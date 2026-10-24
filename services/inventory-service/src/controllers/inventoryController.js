export function createInventoryController({ catalogService, reservationService }) {
  return {
    listProducts: async (req, res) => {
      const { cache, ...page } = await catalogService.listProducts(req.validatedQuery);
      res.setHeader('X-Cache', cache.toUpperCase());
      res.json(page);
    },
    getProduct: async (req, res) => res.json(await catalogService.getProduct(req.params.id)),
    createProduct: async (req, res) =>
      res.status(201).json(await catalogService.createProduct(req.user, req.body)),
    updateProduct: async (req, res) =>
      res.json(await catalogService.updateProduct(req.user, req.params.id, req.body)),
    createSku: async (req, res) => res.status(201).json(await catalogService.createSku(req.user, req.body)),
    createWarehouse: async (req, res) => res.status(201).json(await catalogService.createWarehouse(req.body)),
    listWarehouses: async (_req, res) => res.json({ data: await catalogService.listWarehouses() }),
    setStock: async (req, res) =>
      res.json(await catalogService.setStock(req.user, { ...req.params, ...req.body })),
    getStock: async (req, res) => res.json(await catalogService.getStock(req.validatedQuery.sku)),
    getReservation: async (req, res) => res.json(await reservationService.getForOrder(req.params.orderId)),
  };
}
