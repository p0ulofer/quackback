import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserDto } from './update-user.dto';

describe('UpdateUserDto', () => {
  it('deve falhar quando a senha não for enviada (campo obrigatório)', async () => {
    const dto = plainToInstance(UpdateUserDto, {});

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('password');
    expect(errors[0].constraints).toHaveProperty('isNotEmpty');
  });

  it('deve passar na validação quando a senha e um campo válido forem enviados', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      name: 'Novo Nome',
      password: 'senhaAtual123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve passar na validação quando apenas a senha for enviada', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      password: 'senhaAtual123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve falhar se o email enviado for inválido', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      email: 'email-errado',
      password: 'senhaAtual123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('email');
    expect(errors[0].constraints).toHaveProperty('isEmail');
  });

  it('deve falhar se o nome enviado for menor que minLength(2)', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      name: 'A',
      password: 'senhaAtual123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('name');
    expect(errors[0].constraints).toHaveProperty('minLength');
  });

  it('deve falhar se a senha for vazia', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      name: 'Novo Nome',
      password: '',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('password');
  });
});
