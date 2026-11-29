import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserDto } from './create-user.dto';

describe('CreateUserDto', () => {
  it('deve passar na validação com dados válidos', async () => {
    const dto = plainToInstance(CreateUserDto, {
      name: 'João Silva',
      email: 'joao@email.com',
      password: 'senha123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve falhar se o email for inválido', async () => {
    const dto = plainToInstance(CreateUserDto, {
      name: 'João Silva',
      email: 'email-invalido',
      password: 'senha123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('email');
    expect(errors[0].constraints).toHaveProperty('isEmail');
  });

  it('deve falhar se o nome for menor que minLength(2)', async () => {
    const dto = plainToInstance(CreateUserDto, {
      name: 'J',
      email: 'joao@email.com',
      password: 'senha123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('name');
    expect(errors[0].constraints).toHaveProperty('minLength');
  });

  it('deve falhar se a senha for menor que minLength(6)', async () => {
    const dto = plainToInstance(CreateUserDto, {
      name: 'João Silva',
      email: 'joao@email.com',
      password: '123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('password');
    expect(errors[0].constraints).toHaveProperty('minLength');
  });
});
