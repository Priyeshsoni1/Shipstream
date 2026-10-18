/** HTTP layer only: unpack request, call service, shape response. */
export function createAuthController(authService) {
  return {
    register: async (req, res) => res.status(201).json(await authService.register(req.body)),
    login: async (req, res) => res.json(await authService.login(req.body)),
    refresh: async (req, res) => res.json(await authService.refresh(req.body)),
    logout: async (req, res) => {
      await authService.logout(req.body);
      res.status(204).end();
    },
    me: async (req, res) => res.json({ user: await authService.me(req.user.id) }),
  };
}
