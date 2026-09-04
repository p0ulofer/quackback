import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserDto } from './update-user.dto';

describe('UpdateUserDto', () => {
  it('deve passar na validação quando nenhum campo for enviado (campos opcionais)', async () => {
    const dto = plainToInstance(UpdateUserDto, {});

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve passar na validação quando apenas um campo válido for enviado', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      name: 'Novo Nome',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve falhar se o email enviado for inválido', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      email: 'email-errado',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('email');
    expect(errors[0].constraints).toHaveProperty('isEmail');
  });

  it('deve falhar se o nome enviado for menor que minLength(2)', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      name: 'A',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('name');
    expect(errors[0].constraints).toHaveProperty('minLength');
  });
});