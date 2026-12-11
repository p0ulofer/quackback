import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from './user.entity';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { EmailVerificationService } from '../email-verification/email-verification.service';

// 1. Interceptamos a biblioteca externa bcrypt
jest.mock('bcrypt');

describe('UsersService', () => {
  let service: UsersService;

  // 2. Criamos o mock do repositório com os métodos que o Service utiliza
  const mockUserRepository = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
  };

  const mockEmailVerification = {
    assertRegistrationEmail: jest.fn(),
    requestEmailChange: jest.fn(),
    localeFromHeader: jest.fn().mockReturnValue('pt-BR'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          // Injetamos nosso mock no lugar do repositório real
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: EmailVerificationService,
          useValue: mockEmailVerification,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);

    // Limpamos o histórico dos mocks antes de cada teste para um não interferir no outro
    jest.clearAllMocks();
  });

  it('o service deve estar definido', () => {
    expect(service).toBeDefined();
  });

  // --- TESTES DO MÉTODO CREATE ---
  describe('create', () => {
    it('deve criar e retornar um novo usuário com sucesso', async () => {
      const createUserDto = {
        name: 'Teste',
        email: 'teste@teste.com',
        password: '123',
      };

      // Simula que a busca por email retornou null (ou seja, o email está livre)
      mockUserRepository.findOne.mockResolvedValue(null);

      // Simula o comportamento do bcrypt.hash
      (bcrypt.hash as jest.Mock).mockResolvedValue('senha_hasheada');

      // Simula o comportamento do TypeORM
      const usuarioCriado = {
        ...createUserDto,
        passwordHash: 'senha_hasheada',
      };
      mockUserRepository.create.mockReturnValue(usuarioCriado);
      mockUserRepository.save.mockResolvedValue({ id: '1', ...usuarioCriado });

      // Executa o método
      const result = await service.create(createUserDto);

      // Verificações (Asserts)
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { email: createUserDto.email },
      });
      expect(bcrypt.hash).toHaveBeenCalledWith(createUserDto.password, 12);
      expect(mockUserRepository.save).toHaveBeenCalledWith(usuarioCriado);
      expect(result.id).toEqual('1');
    });

    it('deve lançar ConflictException se o email já estiver em uso', async () => {
      const createUserDto = {
        name: 'Teste',
        email: 'teste@teste.com',
        password: '123',
      };

      // Simula que o findOne encontrou um usuário no banco
      mockUserRepository.findOne.mockResolvedValue({
        id: '2',
        email: 'teste@teste.com',
      });

      // Espera que a promessa seja rejeitada com o erro ConflictException
      await expect(service.create(createUserDto)).rejects.toThrow(
        ConflictException,
      );

      // Garante que o usuário não foi salvo se deu erro
      expect(mockUserRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('findById', () => {
    it('deve retornar o usuário se o ID existir no banco', async () => {
      const usuarioMock = { id: '1', name: 'João' };
      mockUserRepository.findOne.mockResolvedValue(usuarioMock);

      const result = await service.findById('1');

      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: '1' },
      });
      expect(result).toEqual(usuarioMock);
    });

    it('deve lançar NotFoundException se o usuário não for encontrado', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(service.findById('99')).rejects.toThrow(NotFoundException);
    });
  });

  // --- TESTES DO MÉTODO UPDATE ---
  describe('update', () => {
    it('deve atualizar o usuário com sucesso quando a senha estiver correta', async () => {
      const usuarioExistente = {
        id: '1',
        name: 'Antigo',
        email: 'teste@teste.com',
        passwordHash: 'hash_valido',
      };
      const dtoUpdate = { name: 'Novo Nome', password: 'senha-certa' };

      // Mock para o findById (que chama findOne)
      mockUserRepository.findOne.mockResolvedValueOnce(usuarioExistente);
      // Senha atual confere
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const usuarioAtualizado = { ...usuarioExistente, name: dtoUpdate.name };
      mockUserRepository.save.mockResolvedValue(usuarioAtualizado);

      const result = await service.update('1', dtoUpdate);

      expect(result.name).toEqual('Novo Nome');
      expect(mockUserRepository.save).toHaveBeenCalled();
      // A senha enviada nunca deve ser persistida no usuário
      expect(mockUserRepository.save.mock.calls[0][0].password).toBeUndefined();
    });

    it('deve lançar ConflictException ao tentar atualizar para um email que já existe', async () => {
      const usuarioExistente = {
        id: '1',
        name: 'Antigo',
        email: 'velho@teste.com',
        passwordHash: 'hash_valido',
      };
      const dtoUpdate = { email: 'outro@teste.com', password: 'senha-certa' };

      // 1º findOne: busca o usuário pelo ID dentro do findById
      mockUserRepository.findOne.mockResolvedValueOnce(usuarioExistente);
      // 2º findOne: verifica se o novo email já está cadastrado em outro usuário
      mockUserRepository.findOne.mockResolvedValueOnce({
        id: '2',
        email: 'outro@teste.com',
      });
      // Senha atual confere
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.update('1', dtoUpdate)).rejects.toThrow(
        ConflictException,
      );
    });

    it('deve lançar UnauthorizedException quando a senha estiver incorreta', async () => {
      const usuarioExistente = {
        id: '1',
        name: 'Antigo',
        email: 'teste@teste.com',
        passwordHash: 'hash_valido',
      };
      const dtoUpdate = { name: 'Novo Nome', password: 'senha-errada' };

      mockUserRepository.findOne.mockResolvedValueOnce(usuarioExistente);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.update('1', dtoUpdate)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mockUserRepository.save).not.toHaveBeenCalled();
    });

    it('bloqueia a troca de e-mail quando a conta já está verificada', async () => {
      const usuarioExistente = {
        id: '1',
        name: 'João',
        email: 'joao@gmail.com',
        emailVerifiedAt: new Date(),
        passwordHash: 'hash_valido',
      };
      const dtoUpdate = { email: 'outro@gmail.com', password: 'senha-certa' };

      mockUserRepository.findOne.mockResolvedValueOnce(usuarioExistente);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.update('1', dtoUpdate)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockUserRepository.save).not.toHaveBeenCalled();
      expect(mockEmailVerification.requestEmailChange).not.toHaveBeenCalled();
    });

    it('permite a troca de e-mail antes da verificação (recuperação de typo)', async () => {
      const usuarioExistente = {
        id: '1',
        name: 'João',
        email: 'joaozinho@gmail.com',
        emailVerifiedAt: null,
        passwordHash: 'hash_valido',
      };
      const dtoUpdate = { email: 'joao@gmail.com', password: 'senha-certa' };

      mockUserRepository.findOne.mockResolvedValueOnce(usuarioExistente);
      mockUserRepository.findOne.mockResolvedValueOnce(null);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      mockUserRepository.save.mockImplementation(async (user) => user);

      const result = await service.update('1', dtoUpdate);

      expect(result.pendingEmail).toBe('joao@gmail.com');
      expect(
        mockEmailVerification.assertRegistrationEmail,
      ).toHaveBeenCalledWith('joao@gmail.com');
      expect(mockEmailVerification.requestEmailChange).toHaveBeenCalled();
    });
  });

  // --- TESTES DO MÉTODO CHANGEPASSWORD ---
  describe('changePassword', () => {
    it('deve alterar a senha com sucesso se a senha atual estiver correta', async () => {
      const usuarioMock = { id: '1', passwordHash: 'hash_antigo' };
      const dto = { currentPassword: '123', newPassword: '456' };

      // Mock do findById
      mockUserRepository.findOne.mockResolvedValue(usuarioMock);

      // Senha atual bate
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      // Hash da nova senha
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash_novo');

      await service.changePassword('1', dto);

      expect(bcrypt.compare).toHaveBeenCalledWith('123', 'hash_antigo');
      expect(bcrypt.hash).toHaveBeenCalledWith('456', 12);
      expect(mockUserRepository.save).toHaveBeenCalled();
    });

    it('deve lançar UnauthorizedException se a senha atual estiver incorreta', async () => {
      const usuarioMock = { id: '1', passwordHash: 'hash_antigo' };
      const dto = { currentPassword: 'errada', newPassword: '456' };

      mockUserRepository.findOne.mockResolvedValue(usuarioMock);
      // Senha atual não bate
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.changePassword('1', dto)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mockUserRepository.save).not.toHaveBeenCalled();
    });
  });

  // --- TESTES DO MÉTODO REMOVE ---
  describe('remove', () => {
    it('deve remover o usuário com sucesso', async () => {
      const usuarioMock = { id: '1', name: 'Teste' };

      // Mock do findById
      mockUserRepository.findOne.mockResolvedValue(usuarioMock);
      mockUserRepository.remove.mockResolvedValue(usuarioMock);

      await service.remove('1');

      expect(mockUserRepository.remove).toHaveBeenCalledWith(usuarioMock);
    });
  });

  // --- TESTES DO MÉTODO VALIDATEPASSWORD ---
  describe('validatePassword', () => {
    it('deve retornar o usuário se o email e a senha estiverem corretos', async () => {
      const usuarioMock = {
        id: '1',
        email: 'teste@teste.com',
        passwordHash: 'hash',
      };

      // Simula o findByEmail
      mockUserRepository.findOne.mockResolvedValue(usuarioMock);
      // Senha bate
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.validatePassword('teste@teste.com', '123');

      expect(result).toEqual(usuarioMock);
    });

    it('deve retornar null se o usuário não for encontrado pelo email', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      const result = await service.validatePassword(
        'naoexiste@teste.com',
        '123',
      );

      expect(result).toBeNull();
    });

    it('deve retornar null se a senha estiver incorreta', async () => {
      const usuarioMock = {
        id: '1',
        email: 'teste@teste.com',
        passwordHash: 'hash',
      };

      mockUserRepository.findOne.mockResolvedValue(usuarioMock);
      // Senha NÃO bate
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      const result = await service.validatePassword(
        'teste@teste.com',
        'senhaerrada',
      );

      expect(result).toBeNull();
    });
  });
});
