export const naturalScriptVersion = 2;

export const naturalProfessional = {
	identification: "Profissional: Olá, meu nome é Maria. Vou medir sua pressão arterial. Pode me dizer seu nome completo e sua data de nascimento?",
	bladder: "Profissional: Antes de começar, você está com vontade de ir ao banheiro? A bexiga está vazia?",
	exercise: "Profissional: Você fez algum exercício, caminhada ou fisioterapia nos últimos 90 minutos?",
	intake: "Profissional: E nos últimos 30 minutos, tomou café ou bebida alcoólica, comeu alguma coisa ou fumou?",
	explanation: "Profissional: Tudo bem. Agora vou pedir que descanse por cinco minutos. Durante a medida, fique em silêncio, tá bem? Ficou alguma dúvida?",
};

export const naturalPatient = {
	bladder: "Paciente: Está vazia, sim. Fui ao banheiro antes de vir.",
	exercise: "Paciente: Não, não fiz nenhuma dessas atividades nesse período.",
	intake: "Paciente: Não, nada disso nos últimos 30 minutos.",
	explanation: "Paciente: Tá certo. Vou descansar e ficar em silêncio. Não, está tudo claro.",
	results: "Paciente: Ah, entendi. Obrigado!",
};

export function naturalIdentity(patient: { name: string; dateOfBirth: string }): string {
	return `Paciente: Claro. Meu nome é ${patient.name}. Nasci em ${patient.dateOfBirth}.`;
}
