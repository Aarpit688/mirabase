package main

import (
	"context"
	"strings"
	"testing"
)

func TestBranchUnknownSubcommandWithoutSpaceOrAPIKey(t *testing.T) {
	t.Setenv("MIRABASE_SPACE", "")
	t.Setenv("MIRABASE_API_KEY", "")

	err := cmdBranch(context.Background(), []string{"bogus"})

	if err == nil {
		t.Fatal("expected an error for unknown subcommand")
	}

	if !strings.Contains(err.Error(), "bogus") {
		t.Errorf("error should name the unknown subcommand: %v", err)
	}

	if !strings.Contains(err.Error(), branchUsage) {
		t.Errorf("error should include branch usage: %v", err)
	}

	if strings.Contains(err.Error(), "--space is required") {
		t.Errorf("should report unknown subcommand before checking space: %v", err)
	}
}

func TestBranchValidSubcommandsPassValidation(t *testing.T) {
	t.Setenv("MIRABASE_SPACE", "")
	t.Setenv("MIRABASE_API_KEY", "")

	var branchCommand *command

	for i := range commands {
		if commands[i].name == "branch" {
			branchCommand = &commands[i]
			break
		}
	}

	if branchCommand == nil {
		t.Fatal("branch command not found in commands table")
	}

	for _, sub := range branchCommand.sub {
		t.Run(sub, func(t *testing.T) {
			err := cmdBranch(context.Background(), []string{sub})

			if err == nil {
				t.Fatal("expected an error because Space is missing")
			}

			if !strings.Contains(err.Error(), "--space is required") {
				t.Errorf("expected subcommand %q to pass validation and reach Space check, got: %v", sub, err)
			}
		})
	}
}

func TestBranchUnknownSubcommandWithSpaceWithoutAPIKey(t *testing.T) {
	t.Setenv("MIRABASE_SPACE", "x")
	t.Setenv("MIRABASE_API_KEY", "")

	err := cmdBranch(context.Background(), []string{"bogus"})

	if err == nil {
		t.Fatal("expected an error for unknown subcommand")
	}

	if !strings.Contains(err.Error(), "bogus") {
		t.Errorf("error should name the unknown subcommand: %v", err)
	}

	if strings.Contains(strings.ToLower(err.Error()), "api key") {
		t.Errorf("should report unknown subcommand before checking API key: %v", err)
	}
}
