import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

describe('UsersController', () => {
  let controller: UsersController;
  let service: UsersService;

  // 1. Criamos um mock do UsersService
  const mockUsersService = {
    findById: jest.fn(),
    update: jest.fn(),
    changePassword: jest.fn(),
    remove: jest.fn(),
    removeWithPasswordCheck: jest.fn(),
    toPublic: jest.fn((user) => user),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    })
      // 2. Sobrescrevemos o JwtAuthGuard para simular que o usuário está logado
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context) => {
          const req = context.switchToHttp().getRequest();
          req.user = { id: 'user-id-123' }; // Injeta um usuário falso no request
          return true;
        },
      })
      .compile();

    controller = module.get<UsersController>(UsersController);
    service = module.get<UsersService>(UsersService);

    jest.clearAllMocks();
  });

  it('o controller deve estar definido', () => {
    expect(controller).toBeDefined();
  });

  describe('getProfile', () => {
    it('deve retornar o perfil do usuário logado', async () => {
      const usuarioMock = { id: 'user-id-123', name: 'Teste' };
      mockUsersService.findById.mockResolvedValue(usuarioMock);

      const req = { user: { id: 'user-id-123' } };
      const result = await controller.getProfile(req);

      expect(service.findById).toHaveBeenCalledWith('user-id-123');
      expect(result).toEqual(usuarioMock);
    });
  });

  describe('updateProfile', () => {
    it('deve atualizar o perfil do usuário logado', async () => {
      const dto = { name: 'Novo Nome', password: 'senha123' };
      const usuarioAtualizado = { id: 'user-id-123', name: 'Novo Nome' };
      mockUsersService.update.mockResolvedValue(usuarioAtualizado);

      const req = { user: { id: 'user-id-123' } };
      const result = await controller.updateProfile(req, dto);

      expect(service.update).toHaveBeenCalledWith('user-id-123', dto, {
        requesterIp: 'unknown',
        acceptLanguage: undefined,
      });
      expect(result).toEqual(usuarioAtualizado);
    });
  });

  describe('changePassword', () => {
    it('deve alterar a senha com sucesso e retornar mensagem', async () => {
      const dto = { currentPassword: '123', newPassword: '456' };
      mockUsersService.changePassword.mockResolvedValue(undefined);

      const req = { user: { id: 'user-id-123' } };
      const result = await controller.changePassword(req, dto);

      expect(service.changePassword).toHaveBeenCalledWith('user-id-123', dto);
      expect(result).toEqual({ message: 'Senha alterada com sucesso' });
    });
  });

  describe('deleteAccount', () => {
    it('deve excluir a conta do usuário logado e retornar mensagem', async () => {
      mockUsersService.removeWithPasswordCheck.mockResolvedValue(undefined);

      const req = { user: { id: 'user-id-123' } };
      const dto = { password: 'senha123' };
      const result = await controller.deleteAccount(req, dto);

      expect(service.removeWithPasswordCheck).toHaveBeenCalledWith(
        'user-id-123',
        dto,
      );
      expect(result).toEqual({ message: 'Conta excluída com sucesso' });
    });
  });
});
